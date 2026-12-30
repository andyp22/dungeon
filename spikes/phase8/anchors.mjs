// Phase 8 spike: does a bookmark's stored position land on a line of its page? Counts only.
//   node spikes/phase8/anchors.mjs <file number>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPdf } from './lib.mjs';

const { root, paths } = JSON.parse(await readFile('data/phase8/files.json', 'utf8'));
const doc = await openPdf(join(root, paths[Number(process.argv[2])]));
const bare = (s) => s.replace(/[^a-z]/gi, '').toLowerCase();
const result = { total: 0, types: {}, withX: 0, near: 0, nearAndMatching: 0 };
const walk = async (nodes) => {
  for (const node of nodes ?? []) {
    const dest = typeof node.dest === 'string' ? await doc.getDestination(node.dest) : node.dest;
    const page = await doc.getPage((await doc.getPageIndex(dest[0])) + 1);
    const { items } = await page.getTextContent();
    const [, kind, x, y] = dest;
    result.total++;
    result.types[kind.name] = (result.types[kind.name] ?? 0) + 1;
    if (typeof x === 'number' && x > 0) result.withX++;
    const close = items.filter((i) => i.str?.trim() && Math.abs(i.transform[5] + i.height - y) < 30);
    if (close.length) result.near++;
    if (close.some((i) => bare(i.str).length > 2 && bare(node.title).includes(bare(i.str)))) result.nearAndMatching++;
    await walk(node.items);
  }
};
await walk(await doc.getOutline());
console.log(JSON.stringify(result));
