// Makes walls and doors of what the model said of a map (walls-ask.ts) and what code sees on it. No model.
// Usage: node spikes/phase8/walls-build.mjs <original.png> <answer.json> <pixels a square> <walls.json> <overlay.jpg>
// Prints counts only. What it writes is for the DM: keep it out of the repository.
import { readFile, writeFile } from 'node:fs/promises';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const [source, answerFile, sizeText, out, overlay] = process.argv.slice(2);
const size = Number(sizeText);
const CELLS = 12;
const cell = size / CELLS;
const image = await loadImage(await readFile(source));
const answer = JSON.parse(await readFile(answerFile, 'utf8'));
const [w, h] = [Math.ceil(image.width / cell), Math.ceil(image.height / cell)];
const small = createCanvas(w, h);
const ctx = small.getContext('2d');
ctx.drawImage(image, 0, 0, image.width / cell, image.height / cell);
const { data } = ctx.getImageData(0, 0, w, h);
const grey = (x, y) => { const i = 4 * (Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))); return (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10; };

// All places in cells from here on.
const OFFSET = { 'left upper': [0, 0], 'right upper': [450, 0], 'left lower': [0, 450], 'right lower': [450, 450] };
const [across, down] = [image.width / cell / 1000, image.height / cell / 1000];
const doors = answer.doors.map(({ picture, from, to, kind }) => ({ kind, ends: [from, to].map((p) => [(OFFSET[picture][0] + p.x * 0.55) * across, (OFFSET[picture][1] + p.y * 0.55) * down]) }));

const toSide = ([px, py], [x, y], [a, b]) => { const t = Math.max(0, Math.min(1, ((px - x) * (a - x) + (py - y) * (b - y)) / ((a - x) ** 2 + (b - y) ** 2 || 1))); return Math.hypot(px - x - t * (a - x), py - y - t * (b - y)); };
const nearSide = (ends, from, to) => toSide([(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2], from, to) < CELLS;

/** Moves each long side of an outline to where light floor meets dark rock, if that is clear and near. */
let [moved, sides] = [[], 0];
function snapped(points) {
  const area = points.reduce((s, [x, y], i) => { const [a, b] = points[(i + 1) % points.length]; return s + x * b - a * y; }, 0);
  const lines = points.map(([x, y], i) => {
    const [a, b] = points[(i + 1) % points.length];
    const long = Math.hypot(a - x, b - y) || 1;
    // Out of the room.
    const [nx, ny] = [((b - y) / long) * Math.sign(area), (-(a - x) / long) * Math.sign(area)];
    let [best, by] = [-Infinity, 0];
    // Where a door is along the side, what is light and dark is the door.
    if (long >= CELLS && !doors.some(({ ends }) => ends.every(([p, q]) => Math.abs((p - x) * nx + (q - y) * ny) < CELLS) && Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]) > 0.4 * long && nearSide(ends, [x, y], [a, b]))) {
      const step = (o) => { const values = []; for (let t = 0.1; t < 0.9; t += 1 / long) { const [px, py] = [x + (a - x) * t + nx * o, y + (b - y) * t + ny * o]; values.push(grey(px - 3 * nx, py - 3 * ny) - grey(px + 3 * nx, py + 3 * ny)); } return values.sort((p, q) => p - q)[values.length >> 1]; };
      for (let o = -CELLS * 0.6; o <= CELLS * 0.6; o += 0.5) { const v = step(o) - Math.abs(o) * 0.5; if (v > best) [best, by] = [v, o]; }
      sides++;
      if (best < 25) by = 0; else moved.push(Math.abs(by) / CELLS);
    }
    return { x: x + nx * by, y: y + ny * by, dx: (a - x) / long, dy: (b - y) / long };
  });
  return lines.map((l, i) => {
    const k = lines.at(i - 1);
    const cross = k.dx * l.dy - k.dy * l.dx;
    if (Math.abs(cross) < 0.2) return [(l.x), (l.y)];
    const t = ((l.x - k.x) * l.dy - (l.y - k.y) * l.dx) / cross;
    return [k.x + k.dx * t, k.y + k.dy * t];
  });
}
const rooms = answer.rooms.map(({ outline, outdoors }) => { const points = outline.map(({ x, y }) => [x * across, y * down]); return { outdoors, given: points, points: outdoors ? points : snapped(points) }; });

const within = (points, x, y) => { let inside = false; for (let i = 0, j = points.length - 1; i < points.length; j = i++) { const [[a, b], [c, d]] = [points[i], points[j]]; if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) inside = !inside; } return inside; };
const floor = new Uint8Array(w * h);
/** The rooms that each cell is in, by the first. */
const owner = new Int16Array(w * h).fill(-1);
rooms.forEach(({ points }, r) => {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(h, Math.max(...ys)); y++) for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(w, Math.max(...xs)); x++) if (within(points, x + 0.5, y + 0.5)) { floor[y * w + x] = 1; if (owner[y * w + x] < 0) owner[y * w + x] = r; }
});
const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : floor[y * w + x]);
// Where two rooms touch as they were given, and no door is, they are open to each other, though their sides were moved.
const TOUCH = 1;
let openings = 0;
const filled = [];
for (const [r, { given: mine }] of rooms.entries()) for (const [k, { given: theirs }] of rooms.entries()) if (r !== k) mine.forEach(([x, y], i) => {
  const [a, b] = mine[(i + 1) % mine.length];
  const long = Math.hypot(a - x, b - y);
  if (!long) return;
  const [ux, uy] = [(a - x) / long, (b - y) / long];
  const runs = [[]];
  for (let t = 1; t < long - 1; t += 0.5) {
    const p = [x + ux * t, y + uy * t];
    if (within(theirs, ...p) || theirs.some((q, j) => toSide(p, q, theirs[(j + 1) % theirs.length]) <= TOUCH)) runs.at(-1).push(p);
    else if (runs.at(-1).length) runs.push([]);
  }
  for (const run of runs) {
    // At a corner is no way through.
    if (run.length < CELLS / 2 || doors.some(({ ends }) => run.some((p) => toSide(p, ...ends) < CELLS / 2))) continue;
    openings++;
    for (const [px, py] of run) {
      // All between the first floor and the last across the side.
      const line = [];
      for (let o = -0.8 * CELLS; o <= 0.8 * CELLS; o += 0.5) line.push([Math.floor(px - uy * o), Math.floor(py + ux * o)]);
      const [first, last] = [line.findIndex((c) => at(...c)), line.findLastIndex((c) => at(...c))];
      if (first >= 0) for (const [cx, cy] of line.slice(first, last + 1)) if (cx >= 0 && cy >= 0 && cx < w && cy < h) filled.push(cy * w + cx);
    }
  }
});
for (const i of filled) floor[i] = 1;

// The way through each door, from the room on one side to the one on the other.
let blind = 0;
for (const door of doors) {
  const [[x, y], [a, b]] = door.ends;
  const long = Math.hypot(a - x, b - y);
  const [ux, uy] = [(a - x) / long, (b - y) / long];
  const [mx, my] = [(x + a) / 2, (y + b) / 2];
  const reach = [1, -1].map((side) => { for (let o = 0.5; o < 1.5 * CELLS; o += 0.5) if (at(Math.floor(mx - uy * o * side), Math.floor(my + ux * o * side))) return o + 1; return null; });
  if (reach.includes(null)) { blind++; }
  const [front = 0, back = 0] = reach.map((r) => r ?? 0);
  const half = long / 2;
  for (let py = Math.floor(my - long - 20); py < my + long + 20; py++) for (let px = Math.floor(mx - long - 20); px < mx + long + 20; px++) {
    const [vx, vy] = [px + 0.5 - mx, py + 0.5 - my];
    const [along, off] = [vx * ux + vy * uy, -vx * uy + vy * ux];
    if (Math.abs(along) <= half && off <= front && off >= -back && px >= 0 && py >= 0 && px < w && py < h) floor[py * w + px] = 1;
  }
  // As wide as the way really is, and a little into the wall on both sides.
  const end = (dir) => { let t = half - 1; while (t < half + CELLS && at(Math.floor(mx + dir * ux * t), Math.floor(my + dir * uy * t))) t += 0.25; return t + 1; };
  const [p, q] = [end(-1), end(1)];
  door.wide = (p + q) / CELLS;
  door.c = [mx - ux * p, my - uy * p, mx + ux * q, my + uy * q];
}

const next = new Map();
const add = (a, b, c, d) => next.set(`${a},${b}`, [...(next.get(`${a},${b}`) ?? []), [c, d]]);
for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (at(x, y)) {
  if (!at(x, y - 1)) add(x, y, x + 1, y);
  if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
  if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
  if (!at(x - 1, y)) add(x, y + 1, x, y);
}
function simple(points, by) {
  const [a, b] = [points[0], points.at(-1)];
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let [far, k] = [0, 0];
  for (let i = 1; i < points.length - 1; i++) { const p = points[i]; const d = long ? Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / long : Math.hypot(p[0] - a[0], p[1] - a[1]); if (d > far) [far, k] = [d, i]; }
  return far <= by ? [a, b] : [...simple(points.slice(0, k + 1), by).slice(0, -1), ...simple(points.slice(k), by)];
}
const walls = [];
for (const [key] of next) while (next.get(key)?.length) {
  const line = [key.split(',').map(Number)];
  for (let to; (to = next.get(line.at(-1).join())?.pop()); ) line.push(to);
  const points = simple(line, 1.1);
  for (let i = 1; i < points.length; i++) walls.push([...points[i - 1], ...points[i]]);
}

// The check uses the finished lines only: a flood from the first room that no line lets through.
const F = 2;
const [fw, fh] = [w * F, h * F];
function flood(lines, starts) {
  const seen = new Uint8Array(fw * fh);
  for (const [x1, y1, x2, y2] of lines) {
    const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * F * 3) || 1;
    for (let i = 0; i <= n; i++) { const [x, y] = [Math.min(fw - 1, Math.max(0, Math.floor((x1 + ((x2 - x1) * i) / n) * F))), Math.min(fh - 1, Math.max(0, Math.floor((y1 + ((y2 - y1) * i) / n) * F)))]; seen[y * fw + x] = 2; }
  }
  const stack = starts.filter((i) => !seen[i]);
  for (const i of stack) seen[i] = 1;
  while (stack.length) { const i = stack.pop(); const x = i % fw; for (const j of [x ? i - 1 : -1, x < fw - 1 ? i + 1 : -1, i - fw, i + fw]) if (j >= 0 && j < seen.length && !seen[j]) { seen[j] = 1; stack.push(j); } }
  return seen;
}
/** The cell of each room that is farthest from its sides. */
const middles = rooms.map(({ points }, r) => {
  let [best, where] = [-1, 0];
  for (let i = 0; i < floor.length; i += 1) if (owner[i] === r || (owner[i] >= 0 && within(points, (i % w) + 0.5, Math.floor(i / w) + 0.5))) {
    const [x, y] = [(i % w) + 0.5, Math.floor(i / w) + 0.5];
    let near = Infinity;
    points.forEach(([a, b], k) => { const [c, d] = points[(k + 1) % points.length]; const t = Math.max(0, Math.min(1, ((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2 || 1))); near = Math.min(near, Math.hypot(x - a - t * (c - a), y - b - t * (d - b))); });
    if (near > best) [best, where] = [near, Math.floor(y * F) * fw + Math.floor(x * F)];
  }
  return where;
});
const groups = (lines) => { const of = middles.map(() => -1); let n = 0; middles.forEach((m, r) => { if (of[r] >= 0) return; const seen = flood(lines, [m]); middles.forEach((o, k) => { if (seen[o] === 1) of[k] = n; }); if (of[r] < 0) of[r] = n; n++; }); return [n, of]; };
const [openN, open] = groups(walls);
const shut = [...walls, ...doors.map(({ c }) => c)];
const [shutN, closed] = groups(shut);
const all = flood(walls, middles);
let [inside, leaked] = [0, 0];
for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) if (all[y * fw + x] === 1) at(Math.floor(x / F), Math.floor(y / F)) ? inside++ : leaked++;
/** A door does its work if, with only it open, two parts that were apart are joined. */
const idle = doors.filter((door) => groups([...walls, ...doors.filter((other) => other !== door).map(({ c }) => c)])[0] === shutN).length;

const px = (c) => c.map((v) => Math.round(v * cell));
await writeFile(out, JSON.stringify({ size, walls: [...walls.map((c) => ({ c: px(c), kind: 'wall' })), ...doors.map(({ c, kind }) => ({ c: px(c), kind }))] }));
const scale = 1800 / image.width;
const canvas = createCanvas(1800, Math.round(image.height * scale));
const c = canvas.getContext('2d');
c.drawImage(image, 0, 0, canvas.width, canvas.height);
const line = (l, colour, thick) => { c.strokeStyle = colour; c.lineWidth = thick; c.beginPath(); c.moveTo(l[0] * cell * scale, l[1] * cell * scale); c.lineTo(l[2] * cell * scale, l[3] * cell * scale); c.stroke(); };
for (const l of walls) line(l, '#00f', 2.5);
for (const d of doors) line(d.c, { door: '#f00', locked: '#f80', secret: '#f0f' }[d.kind], 4);
await writeFile(overlay, await canvas.encode('jpeg', 88));
moved.sort((a, b) => a - b);
console.log(`${rooms.length} rooms, ${openings} open sides, ${walls.length} walls, ${doors.length} doors (${blind} with no room on a side, ${idle} that part nothing)`);
console.log(`sides moved to the drawn edge: ${moved.length} of ${sides}, half of them by less than ${moved[moved.length >> 1]?.toFixed(2)} squares, at most ${moved.at(-1)?.toFixed(2)}`);
const largest = Math.max(...[...Array(openN).keys()].map((g) => open.filter((o) => o === g).length));
console.log(`doors open: ${openN} separate parts, ${largest} of ${rooms.length} rooms in the largest (not in it: ${open.filter((o) => open.filter((p) => p === o).length < largest).length}); doors shut: ${shutN} parts`);
console.log(`leaked out of the rooms: ${((100 * leaked) / (inside + leaked)).toFixed(2)}% of what was reached`);
