// Phase 8 spike: draws part of a PDF page at a scale, into data/phase8/trial. The pictures are spoilers; only sizes are printed.
//   node spikes/phase8/crop.mjs <file number> <page> <scale> [<x> <y> <width> <height>]   (parts of the page, 0 to 1)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { openPdf, pdfjs } from './lib.mjs';

const require = createRequire(join(process.cwd(), 'mapgen/package.json'));
const { createCanvas } = require('@napi-rs/canvas');
const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const [file, number, scale, x = 0, y = 0, w = 1, h = 1] = process.argv.slice(2).map(Number);
const page = await (await openPdf(join(root, paths[file]))).getPage(number);

// The size of the scan itself, to choose a scale that loses nothing.
const { fnArray, argsArray } = await page.getOperatorList();
const scans = fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.paintImageXObject ? [`${argsArray[i][1]}x${argsArray[i][2]}`] : []));

const viewport = page.getViewport({ scale });
const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
const out = createCanvas(Math.round(w * canvas.width), Math.round(h * canvas.height));
out.getContext('2d').drawImage(canvas, -Math.round(x * canvas.width), -Math.round(y * canvas.height));
await mkdir('data/phase8/trial', { recursive: true });
await writeFile(`data/phase8/trial/${number}.png`, out.toBuffer('image/png'));
console.log(`${number}.png ${out.width}x${out.height}, page ${canvas.width}x${canvas.height}, scans ${scans.join(' ')}`);
