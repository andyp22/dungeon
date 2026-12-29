// Phase 8 spike: can headings be told from body text, and do bookmarks match them? Counts only.
//   node spikes/phase8/headings.mjs <file number>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPdf, bookmarks } from './lib.mjs';

const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const doc = await openPdf(join(root, paths[Number(process.argv[2])]));

const letters = (s) => s.replace(/[^a-z]/gi, '');
const bare = (s) => letters(s).toLowerCase();
const pages = [];
for (let n = 1; n <= doc.numPages; n++) {
  const { items } = await (await doc.getPage(n)).getTextContent();
  const lines = [];
  let text = '';
  let height = 0;
  let y = 0;
  for (const i of items) {
    if (i.str?.trim() && !text.trim()) y = i.transform[5];
    text += i.str ?? '';
    if (i.str?.trim()) height = Math.max(height, i.height);
    if (i.hasEOL) {
      lines.push({ text: text.trim(), height, y });
      text = '';
      height = 0;
    }
  }
  if (text.trim()) lines.push({ text: text.trim(), height, y });
  pages.push(lines);
}

// Headings are set in capitals and small capitals, so OCR gives mostly capital letters.
const isHeading = (l) => {
  const a = letters(l.text);
  return a.length >= 3 && l.text.length < 60 && a.replace(/[^A-Z]/g, '').length / a.length > 0.75 && !/\s[I|]\s/.test(l.text);
};
const headings = pages.flat().filter(isHeading);
const byHeight = {};
for (const h of headings) byHeight[Math.round(h.height)] = (byHeight[Math.round(h.height)] ?? 0) + 1;

const marks = await bookmarks(doc);
let onPage = 0;
for (const m of marks) if (m.page && pages[m.page - 1].map((l) => bare(l.text)).join('').includes(bare(m.title))) onPage++;

const chars = pages.flat().reduce((n, l) => n + l.text.length, 0);
console.log(
  JSON.stringify({
    headings: headings.length,
    byHeight,
    averageCharsBetween: Math.round(chars / headings.length),
    bookmarksFoundOnTheirPage: `${onPage}/${marks.length}`,
  }),
);
