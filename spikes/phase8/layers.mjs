// Phase 8 spike: writes each picture that a PDF page is made of into data/phase8/trial. Spoilers; only sizes are printed.
//   node spikes/phase8/layers.mjs <file number> <page>
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { openPdf, pdfjs } from './lib.mjs';

const require = createRequire(join(process.cwd(), 'mapgen/package.json'));
const { createCanvas } = require('@napi-rs/canvas');
const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const [file, number] = process.argv.slice(2).map(Number);
const page = await (await openPdf(join(root, paths[file]))).getPage(number);
const { fnArray, argsArray } = await page.getOperatorList();
const names = Object.fromEntries(Object.entries(pdfjs.OPS).map(([name, op]) => [op, name]));
console.log(fnArray.map((fn, i) => (/image/i.test(names[fn]) ? `${names[fn]}(${argsArray[i].slice(1).join('x')})` : null)).filter(Boolean).join(' '));
await mkdir('data/phase8/trial', { recursive: true });
let n = 0;
for (const [i, fn] of fnArray.entries()) {
  if (fn !== pdfjs.OPS.paintImageXObject) continue;
  const id = argsArray[i][0];
  const image = await new Promise((done) => (id.startsWith('g_') ? page.commonObjs : page.objs).get(id, done));
  const { width, height, data, kind } = image;
  if (!data) { console.log(`${width}x${height}: no pixels, keys ${Object.keys(image).join()}`); continue; }
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  const step = data.length / (width * height);
  for (let p = 0; p < width * height; p++) {
    for (let c = 0; c < 3; c++) pixels.data[p * 4 + c] = data[p * step + (step >= 3 ? c : 0)];
    pixels.data[p * 4 + 3] = step === 4 ? data[p * 4 + 3] : 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const name = `data/phase8/trial/${number}-layer${n++}.png`;
  await writeFile(name, canvas.toBuffer('image/png'));
  console.log(`${name} ${width}x${height} kind ${kind} step ${step}`);
}
