// Traces the walls of a map by its brightness: floors are light, rock is dark. No model.
// Usage: node spikes/phase8/walls-trace.mjs <copy of the map> <pixels a square> <walls.json> <overlay.jpg>
// Prints counts only. The overlay shows the map: keep it out of the repository.
import { readFile, writeFile } from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const [source, sizeText, out, overlay] = process.argv.slice(2);
const size = Number(sizeText);
/** Cells a square: fine enough for a thin wall. */
const CELLS = 10;
const cell = size / CELLS;
const image = await loadImage(await readFile(source));
const [w, h] = [Math.round(image.width / cell), Math.round(image.height / cell)];
const small = createCanvas(w, h);
const ctx = small.getContext('2d');
ctx.imageSmoothingQuality = 'high';
ctx.drawImage(image, 0, 0, w, h);
const { data } = ctx.getImageData(0, 0, w, h);

// The median around each cell takes away the lines of the grid and keeps the edges.
const raw = new Uint8Array(w * h);
for (let i = 0; i < raw.length; i++) raw[i] = (data[4 * i] * 3 + data[4 * i + 1] * 6 + data[4 * i + 2]) / 10;
const light = new Uint8Array(w * h);
const R = 2;
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
  const near = [];
  for (let b = Math.max(0, y - R); b <= Math.min(h - 1, y + R); b++) for (let a = Math.max(0, x - R); a <= Math.min(w - 1, x + R); a++) near.push(raw[b * w + a]);
  light[y * w + x] = near.sort((a, b) => a - b)[near.length >> 1];
}
// Otsu: the brightness that parts the two kinds best.
const often = new Array(256).fill(0);
for (const v of light) often[v]++;
let [sumAll, best, cutAt] = [often.reduce((s, n, v) => s + n * v, 0), -1, 0];
for (let t = 0, n = 0, s = 0; t < 256; t++) {
  n += often[t]; s += t * often[t];
  if (!n || n === light.length) continue;
  const between = n * (light.length - n) * (s / n - (sumAll - s) / (light.length - n)) ** 2;
  if (between > best) [best, cutAt] = [between, t];
}
const floor = light.map((v) => (v > cutAt ? 1 : 0));

/** The connected parts of one kind. */
function parts(of) {
  const label = new Int32Array(w * h).fill(-1);
  const found = [];
  for (let from = 0; from < label.length; from++) {
    if (label[from] >= 0 || floor[from] !== of) continue;
    const stack = [from]; const cells = []; let edge = false;
    label[from] = found.length;
    while (stack.length) {
      const i = stack.pop(); cells.push(i);
      const [x, y] = [i % w, Math.floor(i / w)];
      if (!x || !y || x === w - 1 || y === h - 1) edge = true;
      for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const j = b * w + a;
        if (a >= 0 && b >= 0 && a < w && b < h && label[j] < 0 && floor[j] === of) { label[j] = found.length; stack.push(j); }
      }
    }
    found.push({ cells, edge });
  }
  return found;
}
const SQUARE = CELLS * CELLS;
// Dark spots on a floor are things or pillars, and light spots in rock are lamps and scratches.
let things = 0;
for (const { cells, edge } of parts(0)) if (!edge && cells.length < 12 * SQUARE) { things++; for (const i of cells) floor[i] = 1; }
for (const { cells } of parts(1)) if (cells.length < 6 * SQUARE) for (const i of cells) floor[i] = 0;
const areas = parts(1);

// The edges between floor and rock, joined to closed outlines.
const next = new Map();
const add = (a, b, c, d) => { const key = `${a},${b}`; next.set(key, [...(next.get(key) ?? []), [c, d]]); };
const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : floor[y * w + x]);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x, y)) {
  if (!at(x, y - 1)) add(x, y, x + 1, y);
  if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
  if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
  if (!at(x - 1, y)) add(x, y + 1, x, y);
}
const outlines = [];
for (const [key] of next) while (next.get(key)?.length) {
  const line = [key.split(',').map(Number)];
  for (;;) {
    const to = next.get(line.at(-1).join())?.pop();
    if (!to) break;
    line.push(to);
  }
  outlines.push(line);
}
/** Douglas-Peucker. */
function simple(points, by) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points.at(-1)];
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let [far, k] = [0, 0];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const d = long ? Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / long : Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (d > far) [far, k] = [d, i];
  }
  return far <= by ? [a, b] : [...simple(points.slice(0, k + 1), by).slice(0, -1), ...simple(points.slice(k), by)];
}
const walls = [];
for (const line of outlines) {
  const points = simple(line, 2.5);
  for (let i = 1; i < points.length; i++) walls.push([...points[i - 1], ...points[i]].map((v) => Math.round(v * cell)));
}
await writeFile(out, JSON.stringify({ width: image.width, height: image.height, size, cells: [w, h], walls, areas: areas.map(({ cells, edge }) => ({ squares: cells.length / SQUARE, edge })) }));
const scale = 1800 / image.width;
const canvas = createCanvas(1800, Math.round(image.height * scale));
const c = canvas.getContext('2d');
c.drawImage(image, 0, 0, canvas.width, canvas.height);
c.strokeStyle = '#00f'; c.lineWidth = 3; c.fillStyle = '#f0f';
for (const [x1, y1, x2, y2] of walls) { c.beginPath(); c.moveTo(x1 * scale, y1 * scale); c.lineTo(x2 * scale, y2 * scale); c.stroke(); c.fillRect(x1 * scale - 2, y1 * scale - 2, 5, 5); }
await writeFile(overlay, await canvas.encode('jpeg', 85));
console.log(`threshold ${cutAt}, ${walls.length} walls, ${things} things on floors, areas of ${areas.map(({ cells, edge }) => Math.round(cells.length / SQUARE) + (edge ? ' (edge)' : '')).join(', ')} squares`);
