// Phase 8 spike: numbered thumbnails of the pictures, or of PDF pages, in data/phase8/pages.
//   node spikes/phase8/sheet.mjs images
//   node spikes/phase8/sheet.mjs pdf <file number>[:<page>,<page>...]...
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { openPdf } from './lib.mjs';

const require = createRequire(join(process.cwd(), 'mapgen/package.json'));
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const [mode, ...ids] = process.argv.slice(2);

const pictures = [];
if (mode === 'images') {
  for (const [id, path] of paths.entries())
    if (/\.(jpe?g|png)$/i.test(path)) pictures.push([`${id}`, await loadImage(await readFile(join(root, path)))]);
} else {
  for (const spec of ids) {
    const [id, only] = spec.split(':');
    const doc = await openPdf(join(root, paths[Number(id)]));
    for (const n of only ? only.split(',').map(Number) : Array.from({ length: doc.numPages }, (_, i) => i + 1)) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 0.6 });
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
      pictures.push([`${id} p${n}`, canvas]);
    }
  }
}

await mkdir('data/phase8/pages', { recursive: true });
const cell = 360;
for (let s = 0; s * 16 < pictures.length; s++) {
  const some = pictures.slice(s * 16, s * 16 + 16);
  const sheet = createCanvas(cell * 4, (cell + 30) * Math.ceil(some.length / 4));
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#888';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (const [k, [label, image]] of some.entries()) {
    const x = (k % 4) * cell;
    const y = Math.floor(k / 4) * (cell + 30);
    const scale = Math.min(cell / image.width, cell / image.height);
    ctx.drawImage(image, x, y + 30, image.width * scale, image.height * scale);
    ctx.fillStyle = '#000';
    ctx.font = '26px sans-serif';
    ctx.fillText(label, x + 6, y + 24);
  }
  const name = `data/phase8/pages/sheet-${mode}${mode === 'pdf' ? `-${ids.map((i) => i.split(':')[0]).join('-')}` : ''}-${s}.png`;
  await writeFile(name, sheet.toBuffer('image/png'));
  console.log(name);
}
