// Phase 8 spike: which pages of a PDF hold large pictures. Prints page numbers and sizes only.
//   node spikes/phase8/embedded.mjs <file number>...
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPdf, pdfjs } from './lib.mjs';

const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
for (const id of process.argv.slice(2)) {
  const doc = await openPdf(join(root, paths[Number(id)]));
  const found = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { fnArray, argsArray } = await (await doc.getPage(n)).getOperatorList();
    for (const [i, fn] of fnArray.entries()) {
      if (fn !== pdfjs.OPS.paintImageXObject) continue;
      const [, w, h] = argsArray[i];
      if (w >= 700 || h >= 700) found.push(`p${n}:${w}x${h}`);
    }
  }
  console.log(id, found.join(' '));
}
