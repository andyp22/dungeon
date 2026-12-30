// Phase 8 spike: how many bookmarks can be matched to a line of their page, allowing OCR errors. Counts only.
//   node spikes/phase8/match.mjs <file number>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPdf, bookmarks } from './lib.mjs';

const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const doc = await openPdf(join(root, paths[Number(process.argv[2])]));
const bare = (s) => s.replace(/[^a-z0-9]/gi, '').toLowerCase().replace(/[l1i]/g, 'i').replace(/0/g, 'o');
// Edits needed to find `needle` anywhere inside `hay`.
const distance = (needle, hay) => {
  let row = new Array(hay.length + 1).fill(0);
  for (let i = 1; i <= needle.length; i++) {
    const next = [i];
    for (let j = 1; j <= hay.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (needle[i - 1] === hay[j - 1] ? 0 : 1));
    row = next;
  }
  return Math.min(...row);
};
const count = { total: 0, foundOnPage: 0 };
for (const m of await bookmarks(doc)) {
  count.total++;
  const { items } = await (await doc.getPage(m.page)).getTextContent();
  const text = bare(items.map((i) => i.str ?? '').join(''));
  const title = bare(m.title.replace(/^(chapter|appendix|part)\s*\w+\s*[:.\-–—]\s*/i, '').replace(/^[A-Z]?\d+[.:]\s*/, ''));
  if (distance(title, text) <= Math.floor(title.length * 0.2)) count.foundOnPage++;
}
console.log(JSON.stringify(count));
