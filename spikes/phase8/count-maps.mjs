// Phase 8 spike: counts the large pictures in PDF pages , or finer scans of a whole page. Prints page numbers and sizes only.
//   node spikes/phase8/count-maps.mjs <file number> <first page> <last page>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPdf, pdfjs } from './lib.mjs';

const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const [file, first, last] = process.argv.slice(2).map(Number);
const doc = await openPdf(join(root, paths[file]));
for (let n = first; n <= Math.min(last, doc.numPages); n++) {
  const page = await doc.getPage(n);
  const { fnArray, argsArray } = await page.getOperatorList();
  const sizes = fnArray.flatMap((fn, i) => (fn === pdfjs.OPS.paintImageXObject ? [argsArray[i].slice(1, 3)] : []));
  const fit = ([w, h]) => Math.min(w, h) >= 400 && Math.max(w, h) / Math.min(w, h) <= 4;
  const apart = sizes.slice(1).filter((s) => Math.max(...s) >= 1000 && fit(s));
  // Without one of its own, a scan much finer than the usual page may have the map in it.
  const large = apart.length ? apart : sizes.slice(0, 1).filter(([w]) => w >= 1700);
  if (large.length) console.log(`p${n} ${large.map((s) => s.join('x')).join(' ')}`);
  page.cleanup();
}
console.log(`done ${first}-${last}`);
