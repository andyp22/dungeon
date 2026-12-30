// Phase 8 spike: finds the grid spacing of each map image and which images show the same map.
// Files are named by number, so nothing printed here is a spoiler.
//   node spikes/phase8/grids.mjs
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(join(process.cwd(), 'mapgen/package.json'));
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));

const grey = (image, w, h) => {
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  return Float32Array.from({ length: w * h }, (_, i) => (data[4 * i] * 3 + data[4 * i + 1] * 6 + data[4 * i + 2]) / 10);
};

// How much brightness changes across each column (or row): grid lines stand out as regular spikes.
const profile = (pixels, w, h, across) => {
  const n = across ? w : h;
  const m = across ? h : w;
  const at = (i, j) => (across ? pixels[j * w + i] : pixels[i * w + j]);
  const sum = new Float64Array(n);
  for (let i = 1; i < n - 1; i++) {
    let lines = 0;
    for (let j = 0; j < m; j++) if (Math.abs(2 * at(i, j) - at(i - 1, j) - at(i + 1, j)) > 12) lines++;
    sum[i] = lines / m;
  }
  const mean = sum.reduce((a, b) => a + b, 0) / n;
  return sum.map((v) => v - mean);
};

// The repeat distance of a profile, and how strong the repeat is (0 to 1).
const period = (p) => {
  const energy = p.reduce((a, v) => a + v * v, 0) || 1;
  const scores = [];
  for (let lag = 20; lag <= 400 && lag < p.length / 3; lag++) {
    let s = 0;
    for (let i = 0; i + lag < p.length; i++) s += p[i] * p[i + lag];
    scores.push([lag, s / energy / (1 - lag / p.length)]);
  }
  const best = Math.max(...scores.map((s) => s[1]));
  // The shortest distance that repeats nearly as well as the best is the grid; longer ones are its multiples.
  const peak = scores.find(([, s], i) => s > 0.6 * best && s >= (scores[i - 1]?.[1] ?? 0) && s >= (scores[i + 1]?.[1] ?? 0));
  return peak ? { px: peak[0], strength: +peak[1].toFixed(2) } : { px: 0, strength: 0 };
};

const maps = [];
for (const [id, path] of paths.entries()) {
  if (!/\.(jpe?g|png)$/i.test(path)) continue;
  const image = await loadImage(await readFile(join(root, path)));
  const { width: w, height: h } = image;
  const pixels = grey(image, w, h);
  const small = grey(image, 48, 48);
  const mean = small.reduce((a, b) => a + b, 0) / small.length;
  const centred = small.map((v) => v - mean);
  const norm = Math.hypot(...centred) || 1;
  maps.push({ id, w, h, x: period(profile(pixels, w, h, true)), y: period(profile(pixels, w, h, false)), print: centred.map((v) => v / norm) });
}

for (const m of maps) {
  const same = maps
    .filter((o) => o !== m && o.w === m.w && o.h === m.h)
    .map((o) => [o.id, o.print.reduce((a, v, i) => a + v * m.print[i], 0)])
    .filter(([, r]) => r > 0.8)
    .map(([id, r]) => `${id}(${r.toFixed(2)})`);
  console.log(`${m.id} ${m.w}x${m.h} x=${m.x.px}/${m.x.strength} y=${m.y.px}/${m.y.strength} like: ${same.join(' ')}`);
}
