import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cut, decode, resized, working } from '../adventure/picture';
import { hashOf } from '../adventure/scan';
import { testImage, testPdf } from '../adventure/test-pdf';
import { NO_MARKS, testMap, testPlan, testRow } from '../adventure/test-map';
import { pixelHash } from '../adventure/pdf-pictures';
import type { MapRow } from '../adventure/versions';
import { type Layer, findFolder, openOriginals } from './originals';

vi.setConfig({ testTimeout: 60_000 });

let root: string;
let folder: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'originals-'));
  folder = join(root, 'reference', 'tale');
  mkdirSync(join(folder, 'maps'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true }));

const MARKED = { ...NO_MARKS, circles: [{ x: 500, y: 500, radius: 15 }] };
/** As `adventure:maps` stores it. */
async function put(name: string, bytes: Buffer, more: Partial<MapRow> = {}): Promise<MapRow> {
  writeFileSync(join(folder, name), bytes);
  const work = working(await decode(bytes), more.area ?? null);
  return testRow(hashOf(bytes), { ...work.measured, gridDrawn: false, clean: true, shown: { file: 'x', columns: 20, rows: 20, feet: 5, use: 'play', crop: [0, 0] }, ...more });
}
const opened = (failed: string[] = []) => openOriginals({ folder, cache: join(root, 'kept'), failed: (what) => failed.push(what) });

describe('the originals of the maps', () => {
  it('are cut and made smaller as their copies are, with the marks on them', async () => {
    const bytes = testMap({ width: 5_000, height: 4_000, mark: 'A1' });
    const row = await put('maps/a.png', bytes, { marks: [MARKED], area: { x: 100, y: 200, width: 800, height: 700 }, shown: { file: 'x', columns: 20, rows: 20, feet: 5, use: 'play', crop: [30, 40] } });
    const originals = opened();
    await originals.locate([row]);
    const layer = (await originals.layerFor(row, [row])) as Layer;
    const { canvas } = working(await decode(bytes), row.area);
    expect(Math.max(canvas.width, canvas.height)).toBe(4_000);
    const wanted = cut(canvas, { x: 30, y: 40, width: canvas.width - 30, height: canvas.height - 40 });
    expect([layer.canvas.width, layer.canvas.height, layer.of]).toEqual([wanted.width, wanted.height, row.hash]);
    expect(pixelHash(layer.canvas)).toBe(pixelHash(wanted));
    await originals.close();
  });

  it('are those of a marked version where the map has no marks, placed as the map is', async () => {
    const plain = await put('plain.png', testPlan(1, { side: 2_000 }), { shown: { file: 'x', columns: 20, rows: 20, feet: 5, use: 'play', crop: [100, 60] } });
    const marked = await put('marked.png', testPlan(1, { side: 2_600, mark: 'A1' }), { marks: [MARKED], clean: false, shown: null });
    const other = await put('other.png', testPlan(2, { side: 2_000, mark: 'B2' }), { marks: [MARKED], clean: false, shown: null });
    const originals = opened();
    await originals.locate([plain, marked, other]);
    const layer = (await originals.layerFor(plain, [other, plain, marked])) as Layer;
    expect([layer.of, layer.canvas.width, layer.canvas.height]).toEqual([marked.hash, 1_900, 1_940]);
    const wanted = cut(resized(await decode(testPlan(1, { side: 2_600, mark: 'A1' })), 2_000, 2_000), { x: 100, y: 60, width: 1_900, height: 1_940 });
    expect(pixelHash(layer.canvas)).toBe(pixelHash(wanted));
    expect(await originals.layerFor(plain, [other, plain])).toMatchObject({ of: other.hash, isSure: false });
    await originals.close();
  });

  it('are those of a marked version that only looks the same, if none surely is, and this is said', async () => {
    const plain = await put('plain.png', testPlan(1));
    const near = await put('near.png', testPlan(2, { mark: 'A1' }), { marks: [MARKED] });
    const sure = await put('sure.png', testPlan(1, { side: 2_600, mark: 'A1' }), { marks: [MARKED] });
    const other = await put('other.png', testMap({ width: 2_000, height: 2_000, mark: 'B2' }), { marks: [MARKED] });
    const originals = opened();
    await originals.locate([plain, near, sure, other]);
    expect(await originals.layerFor(plain, [near, plain, sure])).toMatchObject({ of: sure.hash, isSure: true });
    expect(await originals.layerFor(plain, [other, near, plain])).toMatchObject({ of: near.hash, isSure: false, canvas: { width: 2_000, height: 2_000 } });
    expect(await originals.layerFor(plain, [other, plain])).toBeUndefined();
    await originals.close();
  });

  it('are found in PDF files too, whose pages are not all read again the next time', async () => {
    const map = testMap({ width: 1_600, height: 1_200, mark: 'A1' });
    writeFileSync(join(folder, 'book.pdf'), testPdf([{ images: [await testImage(map, [500, 0, 0, 375, 50, 100])] }]));
    const canvas = await decode(map);
    const row = testRow(pixelHash(canvas), { inPdf: true, width: 1_600, height: 1_200, marks: [MARKED], shown: { file: 'x', columns: 20, rows: 15, feet: 5, use: 'play', crop: [0, 0] } });
    const first = opened();
    expect(await first.locate([row])).toEqual({ missing: [], read: true });
    expect(pixelHash(((await first.layerFor(row, [row])) as Layer).canvas)).toBe(row.hash);
    await first.close();
    const again = opened();
    expect(await again.locate([row])).toEqual({ missing: [], read: false });
    expect(pixelHash(((await again.layerFor(row, [row])) as Layer).canvas)).toBe(row.hash);
    await again.close();
    // One that was changed since is gone through again.
    utimesSync(join(folder, 'book.pdf'), new Date(0), new Date(0));
    const third = opened();
    expect(await third.locate([row])).toEqual({ missing: [], read: true });
    await third.close();
  });

  it('may be missing, which is said and stops nothing', async () => {
    writeFileSync(join(folder, 'book.pdf'), testPdf([[]]));
    const lost = testRow('f'.repeat(64), { inPdf: true });
    for (const read of [true, false]) {
      const originals = opened();
      // The next run knows that it is in none of these PDF files.
      expect(await originals.locate([lost])).toEqual({ missing: [lost.hash], read });
      await originals.close();
    }
    const row = await put('a.png', testMap(), { marks: [MARKED] });
    rmSync(join(folder, 'a.png'));
    const originals = opened();
    expect(await originals.locate([row])).toEqual({ missing: [row.hash], read: false });
    // There is one, though it cannot be laid over.
    expect(await originals.layerFor(row, [row])).toBe('missing');
    await originals.close();
  });

  it('tell which versions are the same, also with a grid, and this is kept', async () => {
    const [a, b, c, d] = [await put('a.png', testPlan(1)), await put('b.png', testPlan(1, { side: 2_300, mark: '7' })), await put('c.png', testPlan(2)), await put('d.png', testPlan(1, { grid: 100 }), { gridDrawn: true })];
    const first = opened();
    await first.locate([a, b, c, d]);
    expect([await first.isSame(a, b), await first.isSame(b, a), await first.isSame(a, c), await first.isSame(a, d)]).toEqual([true, true, false, true]);
    await first.close();
    for (const name of ['a.png', 'b.png', 'c.png', 'd.png']) rmSync(join(folder, name));
    const again = opened();
    await again.locate([a, b, c, d]);
    expect([await again.isSame(b, a), await again.isSame(a, c), await again.isSame(a, d), await again.isSame(c, d)]).toEqual([true, false, true, false]);
    await again.close();
  });

  it('do not trust a list that is broken', async () => {
    const row = await put('a.png', testMap(), { marks: [MARKED] });
    mkdirSync(join(root, 'kept'));
    for (const name of ['places.json', 'compared.json']) writeFileSync(join(root, 'kept', name), '{"x":');
    const originals = opened();
    expect(await originals.locate([row])).toEqual({ missing: [], read: false });
    await originals.close();
  });
});

describe('the folder of an adventure', () => {
  it('is found under reference/ by the files that were imported from it', async () => {
    writeFileSync(join(folder, 'book.pdf'), 'book');
    mkdirSync(join(root, 'reference', 'other'));
    writeFileSync(join(root, 'reference', 'other', 'book.pdf'), 'another');
    const files = [{ path: 'book.pdf', hash: hashOf(readFileSync(join(folder, 'book.pdf'))) }];
    expect(await findFolder(join(root, 'reference'), files)).toBe(folder);
    expect(await findFolder(join(root, 'reference'), [{ path: 'book.pdf', hash: 'x' }])).toBeUndefined();
    expect(await findFolder(join(root, 'nowhere'), files)).toBeUndefined();
    expect(await findFolder(folder, files)).toBe(folder);
  });

  it('is not guessed from nothing', async () => {
    expect(await findFolder(join(root, 'reference'), [])).toBeUndefined();
  });
});
