// The pictures in the pages of a PDF that can be maps. Nothing here knows what they show.
import { createHash } from 'node:crypto';
import { type Canvas, createCanvas } from '@napi-rs/canvas';
import { getDocument, OPS, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { whiten } from './black';
import { fonts, wasm } from './pdf';

export interface PdfPicture {
  /** SHA-256 of its pixels, as they are in the PDF. What the model said is stored under it, so it must stay the same. */
  hash: string;
  /** Counted from 1. */
  page: number;
  /** Its place among the pictures that the page draws. */
  index: number;
}

/** A map is at least this long and this wide, in pixels, and no longer than so many times its width. */
const LEAST = { long: 900, short: 400, shape: 4 };
/** One of these takes the place of the scan of its page. With smaller ones, which may be a part of it, both are taken. */
const INSTEAD = 1_000;
/** How much of its page the first picture covers when it is the page's own scan. */
const COVERS = 0.85;
/** The scan of a page with art in it is this many times as wide as the usual one. */
const FINER = 1.5;
/** Fewer letters than this is a page without text. */
const TEXT = 200;

type Matrix = [number, number, number, number, number, number];
const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

interface Drawn {
  id: string;
  width: number;
  height: number;
  /** From the unit square, in which a picture lies in a PDF, to the page as it is seen, which counts down. */
  matrix: Matrix;
}

/** The pictures that a page draws, in their order. */
async function drawnOn(page: PDFPageProxy): Promise<Drawn[]> {
  const { fnArray, argsArray } = await page.getOperatorList();
  let now = page.getViewport({ scale: 1 }).transform as Matrix;
  const before: Matrix[] = [];
  const found: Drawn[] = [];
  fnArray.forEach((fn, i) => {
    const args = argsArray[i] as unknown[];
    if (fn === OPS.save) before.push(now);
    else if (fn === OPS.restore) now = before.pop() ?? now;
    else if (fn === OPS.transform) now = times(now, args as Matrix);
    else if (fn === OPS.paintFormXObjectBegin) {
      before.push(now);
      if (args[0]) now = times(now, args[0] as Matrix);
    } else if (fn === OPS.paintFormXObjectEnd) now = before.pop() ?? now;
    else if (fn === OPS.paintImageXObject) {
      const [id, width, height] = args as [string, number, number];
      found.push({ id, width, height, matrix: now });
    }
  });
  return found;
}

interface Pixels {
  width: number;
  height: number;
  data?: Uint8Array | Uint8ClampedArray;
}

/** The pixels, turned as the page shows them. A slant, as of a crooked scan, is left as it is. */
async function canvasOf(page: PDFPageProxy, { id, matrix: [a, b, c, d] }: Drawn): Promise<Canvas> {
  const objects = id.startsWith('g_') ? page.commonObjs : page.objs;
  const image = await new Promise<Pixels | null>((resolve) => void objects.get(id, resolve));
  if (!image?.data) throw new TypeError('a picture without pixels');
  const { width, height, data } = image;
  const stored = createCanvas(width, height);
  const pixels = stored.getContext('2d').createImageData(width, height);
  const step = data.length / (width * height);
  if (step !== 3 && step !== 4) {
    // One bit a pixel, and rows of whole bytes.
    if (data.length !== Math.ceil(width / 8) * height) throw new TypeError('a picture of an unknown kind');
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.data.fill((data[y * Math.ceil(width / 8) + (x >> 3)]! >> (7 - (x & 7))) & 1 ? 255 : 0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = 255;
  } else {
    for (let p = 0; p < width * height; p++) {
      for (let at = 0; at < 3; at++) pixels.data[p * 4 + at] = data[p * step + at]!;
      pixels.data[p * 4 + 3] = step === 4 ? data[p * 4 + 3]! : 255;
    }
  }
  stored.getContext('2d').putImageData(pixels, 0, 0);

  const lying = Math.abs(a) >= Math.abs(b);
  // Where a step to the right and a step down in the picture lead on the page. A picture lies upside down in the unit square.
  const [rightX, rightY] = lying ? [Math.sign(a), 0] : [0, Math.sign(b)];
  const [downX, downY] = lying ? [0, -Math.sign(d)] : [-Math.sign(c), 0];
  const seen = lying ? createCanvas(width, height) : createCanvas(height, width);
  const ctx = seen.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, seen.width, seen.height);
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(rightX, rightY, downX, downY, rightX + downX < 0 ? seen.width : 0, rightY + downY < 0 ? seen.height : 0);
  ctx.drawImage(stored, 0, 0);
  ctx.resetTransform();
  return seen;
}

/** SHA-256 of the size and the pixels. */
export function pixelHash(canvas: Canvas): string {
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  return createHash('sha256').update(`${canvas.width}x${canvas.height}:`).update(data).digest('hex');
}

const usable = ({ width, height }: Drawn) => {
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  return long >= LEAST.long && short >= LEAST.short && long <= LEAST.shape * short;
};
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

async function hasText(page: PDFPageProxy): Promise<boolean> {
  const { items } = await page.getTextContent();
  return items.reduce((sum, item) => sum + ('str' in item ? item.str.replace(/[^\p{L}]/gu, '').length : 0), 0) >= TEXT;
}

/** Opens a PDF. Rejects if it is none, or is locked. */
export async function openPictures(data: Uint8Array) {
  const loading = getDocument({ data: new Uint8Array(data), standardFontDataUrl: fonts, wasmUrl: wasm, isOffscreenCanvasSupported: false, isImageDecoderSupported: false, verbosity: 0 });
  const document = await loading.promise.catch(async (error: unknown) => {
    await loading.destroy();
    throw error;
  });
  return {
    /**
     * Those that can be maps, each once: the pictures that lie on a page, or the page's own scan if it
     * has none and is much finer than usual, or has no text. `see` is given the pixels of each, and of
     * some that turn out to be none of them, a page at a time. What is black at an edge is white there.
     */
    async list(see: (hash: string, canvas: Canvas) => void): Promise<{ pictures: PdfPicture[]; failed: unknown[] }> {
      const all: (PdfPicture & { scan?: { width: number; text: boolean } })[] = [];
      const widths: number[] = [];
      const failed: unknown[] = [];
      for (let number = 1; number <= document.numPages; number++) {
        const page = await document.getPage(number);
        try {
          const drawn = await drawnOn(page);
          const { width, height } = page.getViewport({ scale: 1 });
          const [first] = drawn;
          const isScan = first && Math.abs(first.matrix[0] * first.matrix[3] - first.matrix[1] * first.matrix[2]) >= COVERS * width * height;
          if (isScan) widths.push(first.width);
          const separate = drawn.map((picture, index) => ({ picture, index })).filter(({ picture, index }) => usable(picture) && !(isScan && index === 0));
          const isInstead = separate.some(({ picture: { width: across, height: down } }) => Math.max(across, down) >= INSTEAD);
          const taken = [...(!isInstead && isScan && usable(first) ? [{ picture: first, index: 0 }] : []), ...separate];
          for (const { picture, index } of taken) {
            const canvas = await canvasOf(page, picture);
            const hash = pixelHash(canvas);
            see(hash, whiten(canvas));
            all.push({ hash, page: number, index, ...(isScan && index === 0 && { scan: { width: picture.width, text: await hasText(page) } }) });
          }
        } catch (error) {
          failed.push(error);
        } finally {
          page.cleanup();
        }
      }
      const usual = median(widths);
      const pictures = new Map<string, PdfPicture>();
      for (const { hash, page, index, scan } of all) {
        if (scan?.text && scan.width < FINER * usual) continue;
        if (!pictures.has(hash)) pictures.set(hash, { hash, page, index });
      }
      return { pictures: [...pictures.values()], failed };
    },

    /** The pixels of one of them, in the same way or as they are in the PDF. */
    async picture({ page: number, index }: Pick<PdfPicture, 'page' | 'index'>, asStored = false): Promise<Canvas> {
      const page = await document.getPage(number);
      try {
        const drawn = (await drawnOn(page))[index];
        if (!drawn) throw new RangeError('no such picture');
        const canvas = await canvasOf(page, drawn);
        return asStored ? canvas : whiten(canvas);
      } finally {
        page.cleanup();
      }
    },

    close: () => loading.destroy(),
  };
}

export type PdfPictures = Awaited<ReturnType<typeof openPictures>>;
