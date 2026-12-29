// Shared by the phase 8 spike scripts.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(join(process.cwd(), 'service/package.json'));
const pdfjsRoot = dirname(require.resolve('pdfjs-dist/package.json'));
export const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs').catch(
  () => import(new URL(`file:///${pdfjsRoot.replaceAll('\\', '/')}/legacy/build/pdf.mjs`).href),
);

export async function openPdf(path) {
  return pdfjs.getDocument({
    data: new Uint8Array(await readFile(path)),
    standardFontDataUrl: `${join(pdfjsRoot, 'standard_fonts')}/`,
    cMapUrl: `${join(pdfjsRoot, 'cmaps')}/`,
    cMapPacked: true,
    verbosity: 0,
  }).promise;
}

export async function pageStats(doc) {
  const out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { width, height } = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    out.push({
      n,
      width: Math.round(width),
      height: Math.round(height),
      chars: items.reduce((sum, i) => sum + (i.str?.length ?? 0), 0),
    });
  }
  return out;
}

/** The outline, flattened, with each entry's depth and page number. */
export async function bookmarks(doc) {
  const out = [];
  const walk = async (nodes, depth) => {
    for (const node of nodes ?? []) {
      let page = null;
      let y = null;
      try {
        const dest = typeof node.dest === 'string' ? await doc.getDestination(node.dest) : node.dest;
        if (dest) {
          page = (await doc.getPageIndex(dest[0])) + 1;
          y = typeof dest[3] === 'number' ? Math.round(dest[3]) : null;
        }
      } catch {
        // A bookmark that leads nowhere is counted without a page.
      }
      out.push({ title: node.title, depth, page, y });
      await walk(node.items, depth + 1);
    }
  };
  await walk(await doc.getOutline(), 0);
  return out;
}
