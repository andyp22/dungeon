import { createHash } from 'node:crypto';
import type { Canvas } from '@napi-rs/canvas';
import { beforeAll, describe, expect, it } from 'vitest';
import { cut, decode } from './picture';
import { openPictures } from './pdf-pictures';
import { testMap } from './test-map';
import { type TestImage, type TestPage, testImage, testPdf } from './test-pdf';

const lines = Array.from({ length: 12 }, (_, i) => ({ text: `This is line ${i} of a page that tells of something`, y: 700 - 12 * i }));
const of = async (width: number, height: number, seed: number, at?: TestImage['at']) => testImage(testMap({ width, height, seed }), at);

let scan: TestImage;
beforeAll(async () => {
  scan = await of(600, 800, 50);
});

async function found(...pages: TestPage[]) {
  const pdf = await openPictures(testPdf(pages));
  try {
    const seen: { page: number; hash: string; size: string }[] = [];
    const { pictures, failed } = await pdf.list((hash, canvas) => void seen.push({ page: 0, hash, size: `${canvas.width}x${canvas.height}` }));
    return { pictures: pictures.map(({ page, hash }) => ({ page, size: seen.find((one) => one.hash === hash)?.size })), failed, hashes: pictures.map(({ hash }) => hash) };
  } finally {
    await pdf.close();
  }
}
const ordinary = () => ({ lines, images: [scan] });

describe('the pictures in a PDF', () => {
  it('are those that lie on the scan of their page, if they are large and no strips', async () => {
    const small = await of(899, 700, 1, [100, 0, 0, 80, 50, 50]);
    const strip = await of(2_000, 390, 2, [500, 0, 0, 90, 50, 50]);
    const long = await of(2_000, 450, 3, [500, 0, 0, 90, 50, 50]);
    const map = await of(1_000, 700, 4, [300, 0, 0, 210, 50, 50]);
    expect((await found(ordinary(), { lines, images: [scan, small, strip, long, map] }, ordinary())).pictures).toEqual([{ page: 2, size: '1000x700' }]);
  });

  it('are as small as the floor of a house, which is a small part of a page', async () => {
    const floor = await of(952, 864, 9, [300, 0, 0, 270, 50, 50]);
    expect((await found({ lines, images: [scan, floor] })).pictures).toEqual([{ page: 1, size: '952x864' }]);
  });

  it('are found on a page without a scan too, each once in a PDF', async () => {
    const map = await of(1_000, 700, 4, [300, 0, 0, 210, 50, 50]);
    const { pictures, hashes } = await found({ lines, images: [map] }, { lines, images: [map] });
    expect(pictures).toEqual([{ page: 1, size: '1000x700' }]);
    expect(hashes[0]).toMatch(/^[a-f0-9]{64}$/);
  });

  it('are the scan itself where that is much finer than the others', async () => {
    const fine = await of(1_200, 1_600, 5);
    expect((await found(ordinary(), { lines, images: [fine] }, ordinary(), ordinary())).pictures).toEqual([{ page: 2, size: '1200x1600' }]);
  });

  it('are not the scan where that is hardly finer, or has a map of its own on it', async () => {
    const some = await of(850, 1_130, 6);
    const fine = await of(1_200, 1_600, 5);
    const map = await of(1_000, 700, 4, [300, 0, 0, 210, 50, 50]);
    expect((await found(ordinary(), { lines, images: [some] }, { lines, images: [fine, map] }, ordinary())).pictures).toEqual([{ page: 3, size: '1000x700' }]);
  });

  it('are a fine scan and a smaller map on it, as a map under 1000 pixels does not stand for its page', async () => {
    const fine = await of(1_200, 1_600, 5);
    const small = await of(950, 700, 4, [300, 0, 0, 210, 50, 50]);
    expect((await found(ordinary(), { lines, images: [fine, small] }, ordinary())).pictures).toEqual([{ page: 2, size: '1200x1600' }, { page: 2, size: '950x700' }]);
  });

  it('are the scan of a page that has hardly any text', async () => {
    const usual = await of(900, 1_200, 7);
    const other = await of(900, 1_200, 8);
    expect((await found({ lines, images: [usual] }, { lines: lines.slice(0, 1), images: [other] })).pictures).toEqual([{ page: 2, size: '900x1200' }]);
  });
});

describe('a picture in a PDF', () => {
  const read = async (page: TestPage) => {
    const pdf = await openPictures(testPdf([page]));
    try {
      const { pictures } = await pdf.list(() => {});
      return await pdf.picture(pictures[0]!);
    } finally {
      await pdf.close();
    }
  };
  const pixels = (canvas: Canvas) => Buffer.from(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
  const MAP = testMap({ width: 1_000, height: 700, seed: 4 });

  it('is as it is seen on its page, though it is stored turned or mirrored', async () => {
    const upright = await decode(MAP);
    for (const [at, turned] of [
      [[300, 0, 0, 210, 50, 50], 0],
      // Stored upside down, and the page turned as well.
      [[-300, 0, 0, -210, 350, 260], 180],
      // The page is turned a quarter, and so is the picture on it, the other way.
      [[0, 300, -210, 0, 260, 50], 90],
      [[0, -300, 210, 0, 50, 350], 270],
    ] as const) {
      const canvas = await read({ lines, images: [await testImage(MAP, [...at])], turned });
      expect([canvas.width, canvas.height]).toEqual([1_000, 700]);
      expect(pixels(canvas).equals(pixels(upright))).toBe(true);
    }
    const mirrored = await read({ lines, images: [await testImage(MAP, [-300, 0, 0, 210, 350, 50])] });
    expect(pixels(cut(mirrored, { x: 0, y: 0, width: 1, height: 700 })).equals(pixels(cut(upright, { x: 999, y: 0, width: 1, height: 700 })))).toBe(true);
    const turned = await read({ lines, images: [await testImage(MAP, [300, 0, 0, 210, 50, 50])], turned: 90 });
    expect([turned.width, turned.height]).toEqual([700, 1_000]);
  });

  it('is white where it is black at its edge, and is known by the pixels that it had before', async () => {
    const black = testMap({ width: 1_000, height: 700, seed: 4, black: [[0, 0, 208, 700]] });
    const before = pixels(await decode(black));
    const pdf = await openPictures(testPdf([{ lines, images: [await testImage(black, [300, 0, 0, 210, 50, 50])] }]));
    try {
      const seen: Canvas[] = [];
      const { pictures } = await pdf.list((_hash, canvas) => void seen.push(canvas));
      // The answers of the model are stored under it, and would else all be paid for again.
      expect(pictures.map(({ hash }) => hash)).toEqual([createHash('sha256').update('1000x700:').update(before).digest('hex')]);
      for (const canvas of [seen[0]!, await pdf.picture(pictures[0]!)]) {
        const after = pixels(canvas);
        expect([after.length, after.subarray(0, 4).toString('hex'), after.subarray(207 * 4, 208 * 4).toString('hex')]).toEqual([before.length, 'ffffffff', 'ffffffff']);
        expect(after.subarray(208 * 4, 1_000 * 4).equals(before.subarray(208 * 4, 1_000 * 4))).toBe(true);
      }
    } finally {
      await pdf.close();
    }
  });

  it('cannot be read from what is no PDF', async () => {
    await expect(openPictures(Buffer.from('words'))).rejects.toThrow();
  });
});
