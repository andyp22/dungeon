// Phase 8 spike: how a PDF's text is laid out, as counts only.
//   node spikes/phase8/structure.mjs <file number>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPdf, bookmarks } from './lib.mjs';

const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const doc = await openPdf(join(root, paths[Number(process.argv[2])]));

const tally = (map, key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
const top = (map, n = 14) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1]).slice(0, n));

const heights = new Map();
const fonts = new Set();
const columns = { one: 0, two: 0, other: 0 };
let returns = 0;
let twoColumnItems = 0;
const lines = [];
for (let n = 1; n <= doc.numPages; n++) {
  const page = await doc.getPage(n);
  const { width } = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  const text = items.filter((i) => i.str?.trim());
  if (text.length < 20) {
    columns.other++;
    continue;
  }
  for (const i of text) {
    tally(heights, Math.round(i.height), i.str.length);
    fonts.add(i.fontName.replace(/^g_d\d+_/, ''));
  }
  // A line belongs to the side it starts on; a two-column page has many starts on both.
  const side = (i) => (i.transform[4] < width * 0.45 ? 0 : 1);
  const right = text.filter((i) => side(i) === 1).length / text.length;
  if (right > 0.25) {
    columns.two++;
    twoColumnItems += text.length;
    // How often the stored order goes from the right column back to the left.
    for (let k = 1; k < text.length; k++) if (side(text[k - 1]) === 1 && side(text[k]) === 0) returns++;
  } else columns.one++;
  let line = '';
  for (const i of items) {
    line += i.str ?? '';
    if (i.hasEOL) {
      lines.push(line.trim());
      line = '';
    }
  }
  lines.push(line.trim());
}

const marks = await bookmarks(doc);
const depths = new Map();
for (const m of marks) tally(depths, m.depth);
const pages = marks.map((m) => m.page).filter(Boolean);
const gaps = pages.slice(1).map((p, i) => p - pages[i]);

const count = (re) => lines.filter((l) => re.test(l)).length;
const words = lines.join(' ').split(/\s+/).filter((w) => /[a-z]/i.test(w));
const odd = words.filter((w) => !/^[("'“‘]*([A-Za-z]+([’'-][A-Za-z]+)*|\d*[a-z]{0,2}|[+-]?\d+d\d+([+-]\d+)?)[)"'”’.,:;!?]*$/.test(w));

console.log(
  JSON.stringify(
    {
      columns,
      rightToLeftReturnsPerTwoColumnPage: columns.two ? +(returns / columns.two).toFixed(1) : 0,
      itemsPerTwoColumnPage: columns.two ? Math.round(twoColumnItems / columns.two) : 0,
      fonts: fonts.size,
      charsByTextHeight: top(heights),
      bookmarks: {
        total: marks.length,
        byDepth: Object.fromEntries(depths),
        withPage: pages.length,
        withPosition: marks.filter((m) => m.y !== null).length,
        firstPage: Math.min(...pages),
        lastPage: Math.max(...pages),
        inOrder: gaps.every((g) => g >= 0),
        widestGapPages: gaps.length ? Math.max(...gaps) : 0,
        gaps: gaps.join(' '),
      },
      statBlocks: {
        armorClass: count(/^Armor Class\b/i),
        hitPoints: count(/^Hit Points\b/i),
        speed: count(/^Speed\b/i),
        challenge: count(/^Challenge\b/i),
        abilityHeader: count(/STR\s+DEX\s+CON/i),
        challengeWithXp: count(/^Challenge\b.*\(\s*[\d,]+\s*XP\)/i),
        actionsHeading: count(/^ACT[I1l]ONS$/i),
      },
      tables: {
        dieHeadings: count(/^d\s?(4|6|8|10|12|20|100)\b/i),
        rangeRows: count(/^(\d{1,3}|0O)\s?[-–—]\s?(\d{1,3}|00)\s+\S/),
      },
      words: words.length,
      oddWordPercent: +((100 * odd.length) / words.length).toFixed(1),
    },
    null,
    1,
  ),
);
