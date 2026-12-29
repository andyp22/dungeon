// Phase 8 spike: counts the files in an adventure folder. Files are named by number;
// the number-to-path list goes in data/phase8/files.json and is never printed.
//   node spikes/phase8/inventory.mjs reference/<folder>
import { readdir, readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { createRequire } from 'node:module';
import { openPdf, pageStats, bookmarks } from './lib.mjs';

const root = process.argv[2];
const require = createRequire(join(process.cwd(), 'mapgen/package.json'));
const { loadImage } = require('@napi-rs/canvas');

const paths = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter((e) => e.isFile())
  .map((e) => relative(root, join(e.parentPath, e.name)))
  .sort();
const folders = [...new Set(paths.map((p) => p.split(/[\\/]/).slice(0, -1).join('/')))];
await mkdir('data/phase8', { recursive: true });
await writeFile('data/phase8/files.json', JSON.stringify({ root, paths }, null, 1));

for (const [id, path] of paths.entries()) {
  const full = join(root, path);
  const ext = extname(path).toLowerCase();
  const kb = Math.round((await stat(full)).size / 1024);
  const row = { id, dir: folders.indexOf(path.split(/[\\/]/).slice(0, -1).join('/')), ext, kb };
  if (ext === '.pdf') {
    const doc = await openPdf(full);
    const pages = await pageStats(doc);
    const info = (await doc.getMetadata()).info;
    Object.assign(row, {
      pages: doc.numPages,
      chars: pages.reduce((n, p) => n + p.chars, 0),
      emptyPages: pages.filter((p) => p.chars < 100).length,
      size: `${pages[0].width}x${pages[0].height}`,
      bookmarks: (await bookmarks(doc)).length,
      made: String(info.Producer ?? info.Creator ?? '').slice(0, 30),
    });
    await doc.loadingTask.destroy();
  } else if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
    const image = await loadImage(await readFile(full));
    row.px = `${image.width}x${image.height}`;
  }
  console.log(JSON.stringify(row));
}
