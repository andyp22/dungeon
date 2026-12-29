// Phase 8 spike: draws a PDF page and writes out its text, into data/phase8/pages.
// Both are spoilers: nothing but counts is printed here.
//   node spikes/phase8/page.mjs <file number> <page>...
//   node spikes/phase8/page.mjs <file number> find <regex>   (prints page numbers and match counts)
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { openPdf } from './lib.mjs';

const require = createRequire(join(process.cwd(), 'mapgen/package.json'));
const { createCanvas } = require('@napi-rs/canvas');
const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const [file, ...rest] = process.argv.slice(2);
const doc = await openPdf(join(root, paths[Number(file)]));

const textOf = async (page) => {
  const { items } = await page.getTextContent();
  return items.map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('');
};

if (rest[0] === 'find') {
  const re = new RegExp(rest[1], 'gim');
  const hits = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const found = (await textOf(await doc.getPage(n))).match(re)?.length ?? 0;
    if (found) hits.push(`${n}:${found}`);
  }
  console.log(hits.join(' '));
} else {
  await mkdir('data/phase8/pages', { recursive: true });
  for (const n of rest.map(Number)) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 1.5 });
    const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    const base = `data/phase8/pages/${file}-${n}`;
    await writeFile(`${base}.png`, canvas.toBuffer('image/png'));
    const text = await textOf(page);
    await writeFile(`${base}.txt`, text);
    console.log(`${base}: ${text.length} characters`);
  }
}
