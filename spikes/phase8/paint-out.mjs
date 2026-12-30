// Phase 8 spike: paints marks out of a map. Each is replaced by the patch near it whose surroundings are most alike.
//   node spikes/phase8/paint-out.mjs <picture> <marks.json> <out.png>
// Marks: {scale, circles: [[x, y, radius]], rects: [[x, y, width, height]], lines: [[[x, y], ...]]}, times scale in pixels of the picture.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(join(process.cwd(), 'mapgen/package.json'));
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const [from, marksAt, to] = process.argv.slice(2);
const began = Date.now();
const image = await loadImage(await readFile(from));
const { width: W, height: H } = image;
const canvas = createCanvas(W, H);
const ctx = canvas.getContext('2d');
ctx.drawImage(image, 0, 0);
const pixels = ctx.getImageData(0, 0, W, H);
const px = pixels.data;
const { scale, circles, rects, lines } = JSON.parse(await readFile(marksAt, 'utf8'));

const TILE = 90;
/** Pieces to fill: where they are and which pixels belong to them. */
const pieces = [];
for (const [x, y, r] of circles.map((c) => c.map((n) => n * scale))) pieces.push({ x0: x - r, y0: y - r, x1: x + r, y1: y + r, has: (i, j) => (i - x) ** 2 + (j - y) ** 2 <= r * r });
for (const [x, y, w, h] of rects.map((c) => c.map((n) => n * scale))) {
  const [across, down] = [Math.ceil(w / TILE), Math.ceil(h / TILE)];
  for (let b = 0; b < down; b++) for (let a = 0; a < across; a++) pieces.push({ x0: x + (a * w) / across, x1: x + ((a + 1) * w) / across, y0: y + (b * h) / down, y1: y + ((b + 1) * h) / down, has: () => true });
}
for (const line of lines) line.slice(1).forEach(([bx, by], k) => {
  const [ax, ay] = line[k];
  const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 9);
  for (let i = 0; i <= n; i++) {
    const [x, y, r] = [(ax + ((bx - ax) * i) / n) * scale, (ay + ((by - ay) * i) / n) * scale, 8 * scale];
    pieces.push({ x0: x - r, y0: y - r, x1: x + r, y1: y + r, has: (i2, j2) => (i2 - x) ** 2 + (j2 - y) ** 2 <= r * r });
  }
});

const masked = new Uint8Array(W * H);
for (const p of pieces) {
  p.inside = [];
  for (let j = Math.max(0, Math.floor(p.y0)); j <= Math.min(H - 1, p.y1); j++)
    for (let i = Math.max(0, Math.floor(p.x0)); i <= Math.min(W - 1, p.x1); i++) if (p.has(i, j)) { p.inside.push([i, j]); masked[j * W + i] = 1; }
}
/** How many masked pixels lie in a rectangle: nothing is copied from a mark. Taken once, so that a filled place is no source either. */
const sums = new Int32Array((W + 1) * (H + 1));
for (let j = 0; j < H; j++) for (let i = 0, row = 0; i < W; i++) sums[(j + 1) * (W + 1) + i + 1] = sums[j * (W + 1) + i + 1] + (row += masked[j * W + i]);
const marksIn = (x0, y0, x1, y1) => sums[y1 * (W + 1) + x1] - sums[y0 * (W + 1) + x1] - sums[y1 * (W + 1) + x0] + sums[y0 * (W + 1) + x0];

const RING = 22;
const REACH = 420;
let unmatched = 0;
for (const p of pieces) {
  const own = new Set(p.inside.map(([i, j]) => j * W + i));
  const [x0, y0, x1, y1] = [Math.max(0, Math.floor(p.x0) - RING), Math.max(0, Math.floor(p.y0) - RING), Math.min(W, Math.ceil(p.x1) + RING), Math.min(H, Math.ceil(p.y1) + RING)];
  const ring = [];
  const edge = [];
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    if (masked[j * W + i] || own.has(j * W + i)) continue;
    const near = [-3, 0, 3].some((a) => [-3, 0, 3].some((b) => own.has((j + b) * W + i + a)));
    if (near) edge.push([i, j]);
    if ((i + j * 3) % 7 === 0) ring.push([i, j]);
  }
  const cost = (dx, dy, most) => {
    if (x0 + dx < 0 || y0 + dy < 0 || x1 + dx > W || y1 + dy > H || marksIn(x0 + dx, y0 + dy, x1 + dx, y1 + dy)) return Infinity;
    let sum = 0;
    for (const [i, j] of ring) {
      const [a, b] = [(j * W + i) * 4, ((j + dy) * W + i + dx) * 4];
      sum += (px[a] - px[b]) ** 2 + (px[a + 1] - px[b + 1]) ** 2 + (px[a + 2] - px[b + 2]) ** 2;
      if (sum > most) return Infinity;
    }
    return sum;
  };
  let best = { cost: Infinity, dx: 0, dy: 0 };
  const look = (dx, dy) => { const c = cost(dx, dy, best.cost); if (c < best.cost) best = { cost: c, dx, dy }; };
  for (let dy = -REACH; dy <= REACH; dy += 4) for (let dx = -REACH; dx <= REACH; dx += 4) look(dx, dy);
  const { dx: cx, dy: cy } = best;
  for (let dy = cy - 3; dy <= cy + 3; dy++) for (let dx = cx - 3; dx <= cx + 3; dx++) look(dx, dy);
  if (best.cost === Infinity) { unmatched++; continue; }
  const { dx, dy } = best;
  // The difference at the edge is spread over the patch, so that no seam shows.
  const some = edge.filter((_, k) => k % Math.max(1, Math.floor(edge.length / 80)) === 0);
  const off = some.map(([i, j]) => [0, 1, 2].map((c) => px[(j * W + i) * 4 + c] - px[((j + dy) * W + i + dx) * 4 + c]));
  const filled = p.inside.map(([i, j]) => {
    let [w, r, g, b] = [0, 0, 0, 0];
    some.forEach(([a, c], k) => { const d = 1 / ((i - a) ** 2 + (j - c) ** 2) ** 1.5; w += d; r += d * off[k][0]; g += d * off[k][1]; b += d * off[k][2]; });
    const s = ((j + dy) * W + i + dx) * 4;
    return [px[s] + (w && r / w), px[s + 1] + (w && g / w), px[s + 2] + (w && b / w)];
  });
  p.inside.forEach(([i, j], k) => { const at = (j * W + i) * 4; for (let c = 0; c < 3; c++) px[at + c] = filled[k][c]; masked[j * W + i] = 0; });
}
ctx.putImageData(pixels, 0, 0);
await writeFile(to, canvas.toBuffer('image/png'));
console.log(`${pieces.length} pieces, ${unmatched} without a match, ${((Date.now() - began) / 1000).toFixed(1)} s`);
