// The text of a PDF as lines, and its bookmarks. Nothing here knows what the text is about.
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import { getDocument, OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface Line {
  text: string;
  /** Height of its largest letters, in points. */
  size: number;
  /** Points up from the bottom of the page. */
  y: number;
  /** It ends in the middle of a word, which the next line finishes. */
  split: boolean;
}

export interface Mark {
  title: string;
  /** The titles of the bookmarks it is under, outermost first. */
  above: string[];
  /** Counted from 1. */
  page: number;
}

export interface Pdf {
  pages: { height: number; lines: Line[] }[];
  marks: Mark[];
}

const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
export const fonts = `${root}/standard_fonts/`;
/** What some kinds of pictures are decoded with. */
export const wasm = `${root}/wasm/`;
const SOFT_HYPHEN = '\u00ad';
/** Text turned further than this, in radians, is not a line of a crooked scan. */
const CROOKED = (10 * Math.PI) / 180;
const bare = (text: string) => text.replace(/\s/g, '');

/**
 * The text just before each soft hyphen of a page. A word broken at the end of a line carries one,
 * which the text that pdfjs gives leaves out, so it is looked for in what the page draws.
 */
async function breaks(page: PDFPageProxy): Promise<string[]> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const found: string[] = [];
  let before = '';
  fnArray.forEach((fn, i) => {
    if (fn !== OPS.showText) return;
    for (const glyph of (argsArray[i] as [({ unicode?: string } | number)[]])[0]) {
      if (typeof glyph !== 'object' || !glyph?.unicode) continue;
      if (glyph.unicode === SOFT_HYPHEN) found.push(before);
      else before = (before + bare(glyph.unicode)).slice(-8);
    }
  });
  return found;
}

async function lines(page: PDFPageProxy): Promise<Line[]> {
  const { items } = await page.getTextContent();
  const ends = await breaks(page);
  const out: Line[] = [];
  let text = '';
  let size = 0;
  let y = 0;
  const finish = () => {
    const whole = text.replaceAll(SOFT_HYPHEN, '').trim();
    if (whole) {
      const end = bare(whole);
      const split = /\p{L}$/u.test(end) && ends.some((before) => before && (end.endsWith(before) || before.endsWith(end)));
      out.push({ text: whole, size, y, split });
    }
    text = '';
    size = 0;
  };
  for (const item of items) {
    if (!('str' in item)) continue;
    const [along, rise, , , , up] = item.transform as number[];
    // Text turned far is a watermark or a tab in a margin.
    if (Math.abs(Math.atan2(rise!, along!)) <= CROOKED) {
      if (item.str.trim()) {
        if (!size) y = Math.round(up!);
        size = Math.max(size, Math.round(item.height * 10) / 10);
      }
      text += item.str;
    }
    if (item.hasEOL) finish();
  }
  finish();
  return out;
}

async function marks(document: PDFDocumentProxy): Promise<Mark[]> {
  type Node = Awaited<ReturnType<PDFDocumentProxy['getOutline']>>[number];
  const out: Mark[] = [];
  const walk = async (nodes: Node[] | null, above: string[]) => {
    for (const node of nodes ?? []) {
      try {
        const destination = typeof node.dest === 'string' ? await document.getDestination(node.dest) : node.dest;
        if (destination) out.push({ title: node.title, above, page: (await document.getPageIndex(destination[0] as never)) + 1 });
      } catch {
        // A bookmark that leads nowhere is left out; those under it are still read.
      }
      await walk(node.items as Node[], [...above, node.title]);
    }
  };
  await walk(await document.getOutline(), []);
  return out;
}

export async function readPdf(data: Uint8Array): Promise<Pdf> {
  // pdfjs takes the buffer it is given, so it is given its own.
  const loading = getDocument({ data: new Uint8Array(data), standardFontDataUrl: fonts, verbosity: 0 });
  try {
    const document = await loading.promise;
    const pages: Pdf['pages'] = [];
    for (let n = 1; n <= document.numPages; n++) {
      const page = await document.getPage(n);
      pages.push({ height: page.getViewport({ scale: 1 }).height, lines: await lines(page) });
    }
    return { pages, marks: await marks(document) };
  } finally {
    await loading.destroy();
  }
}
