import { type Canvas, createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { png } from '../maps/fixtures';
import { alike, cut, decode, forModel, measure, resized, working } from './picture';
import { type MadeUp, testDrawing, testFloor, testMap, testScan } from './test-map';

const read = async (made: MadeUp, kind?: 'png' | 'jpg' | 'webp') => measure(await decode(testMap(made, kind)));
const plain = () => createCanvas(300, 300).toBuffer('image/png');

describe('the grid of a picture', () => {
  it.each([
    ['of 72 pixels', { grid: 72 }, 72, 0],
    ['that does not begin at the edge', { grid: 72, from: 31 }, 72, 31],
    ['of small squares', { grid: 20, from: 7 }, 20, 7],
    ['of large squares', { width: 2_000, height: 1_600, grid: 150, from: 149 }, 150, 149],
    ['of a size between two pixels', { width: 2_000, height: 1_600, grid: 40.4, from: 10 }, 40.4, 10],
  ])('is measured, %s', async (_case, made, size, from) => {
    const { grid } = await read(made);
    expect(Math.abs((grid?.size ?? 0) - size)).toBeLessThan(0.05);
    if (Number.isInteger(size)) expect(grid?.size).toBe(size);
    for (const at of [grid?.x ?? 0, grid?.y ?? 0]) expect(Math.abs(at - from)).toBeLessThanOrEqual(1);
  });

  it('is measured where it begins in each direction', async () => {
    const canvas = await decode(testMap({ width: 1_100, height: 900, grid: 72 }));
    expect(measure(cut(canvas, { x: 20, y: 50, width: 1_000, height: 800 })).grid).toEqual({ size: 72, x: 52, y: 22 });
  });

  it.each(['jpg', 'webp'] as const)('is measured in a %s', async (kind) => {
    expect((await read({ width: 1_440, height: 1_080, grid: 72 }, kind)).grid?.size).toBe(72);
  });

  it.each([
    ['none is drawn', {}],
    ['none is drawn on another', { seed: 7, width: 2_000, height: 1_500 }],
    ['a floor in one corner has tiles', { tiles: 25 }],
    ['the lines are not of squares', { grid: [72, 50] as [number, number] }],
  ])('is not there when %s', async (_case, made) => {
    expect((await read(made)).grid).toBeNull();
  });

  it.each([
    ['of a painting', { painted: true, jpeg: 40 }],
    ['of a painting, hardly saved with losses', { painted: true, seed: 4, jpeg: 80 }],
    ['of a large painting', { painted: true, seed: 2, width: 2_000, height: 1_500, jpeg: 55 }],
    ['of a map', { jpeg: 25 }],
  ])('is not taken from the blocks of a JPEG, %s', async (_case, made) => {
    expect(measure(await testScan(made)).grid).toBeNull();
  });

  it('is not taken from the blocks of a JPEG that was cut', async () => {
    const canvas = await testScan({ painted: true, width: 1_200, height: 1_000, jpeg: 40 });
    expect(measure(cut(canvas, { x: 101, y: 59, width: 1_003, height: 850 })).grid).toBeNull();
  });

  it.each([
    [47.3, 11, {}],
    [44, 30, {}],
    [72, 0, {}],
    [18.17, 5, {}],
    [36.4, 9, { thick: 3 }],
    [125, 60, { thick: 5 }],
    [41.25, 20, { thick: 2, line: 'rgba(255, 255, 255, 0.7)' }],
  ])('is measured in spite of the blocks of a JPEG, of %d pixels', async (size, from, more) => {
    const { grid } = measure(await testScan({ painted: true, width: 2_000, height: 1_500, jpeg: 50, grid: size, from, ...more }));
    expect(Math.abs((grid?.size ?? 0) - size)).toBeLessThan(0.05);
    // In the middle of a thick line, or nearly.
    const middle = from + (((more as MadeUp).thick ?? 1) - 1) / 2;
    for (const at of [grid?.x ?? -9, grid?.y ?? -9]) expect(Math.abs(at - middle)).toBeLessThanOrEqual(1.5);
  });

  // Every second of these lines was once taken for all of them.
  it.each<[number, MadeUp]>([
    [9, {}], [10.5, {}], [12, {}], [14.6, {}], [10.5, { line: 'rgba(0, 0, 0, 0.2)' }], [13, { line: 'rgba(255, 255, 255, 0.5)' }],
  ])('is measured down to small squares, of %d pixels: %j', async (size, more) => {
    const made = { painted: true, width: 1_600, height: 1_200, grid: size, from: 5, ...more };
    for (const canvas of [await decode(testMap(made)), await testScan({ ...made, jpeg: 40 }), await testScan({ ...made, jpeg: 80 })]) {
      const { grid } = measure(canvas);
      expect(Math.abs((grid?.size ?? 0) - size)).toBeLessThan(0.05);
      for (const at of [grid?.x ?? -9, grid?.y ?? -9]) expect(Math.min(Math.abs(at - 5), size - Math.abs(at - 5))).toBeLessThanOrEqual(1.5);
    }
  }, 30_000);

  it.each([8.6, 9.5, 9.75, 10.5, 11.25, 12.5, 13.5, 15.2])('is right or not there where a size ends between two pixels, never twice or half as large again: %d', async (size) => {
    const found = [];
    for (const line of ['rgba(255,255,255,0.3)', 'rgba(255,255,255,0.5)', 'rgba(0,0,0,0.3)', 'rgba(0,0,0,0.5)']) {
      for (const painted of [false, true]) {
        const made = { width: 1_500, height: 1_100, grid: size, from: 4, line, painted };
        for (const canvas of [testDrawing(made), await testScan({ ...made, jpeg: 50 })]) found.push(measure(canvas).grid?.size ?? null);
      }
    }
    for (const one of found) if (one !== null) expect(Math.abs(one - size)).toBeLessThan(0.1);
    // Of dark lines on a clean picture it is known, but for those that lie near the blocks of a JPEG.
    if (size > 9 && size < 15) expect(found[8]).not.toBeNull();
  }, 30_000);

  // At 8 and 16 pixels are the edges of the blocks of a JPEG.
  it.each([8, 16])('is not there where nobody can tell its squares from the blocks of a JPEG, of %d pixels', async (grid) => {
    for (const canvas of [await decode(testMap({ painted: true, grid })), await testScan({ painted: true, grid, jpeg: 50 })]) expect(measure(canvas).grid).toBeNull();
  });

  it.each([7.9, 8.1, 8.2, 8.3, 15.8, 15.9, 16.1, 16.2])('is right or not there near those sizes, never another: %d', async (size) => {
    for (const canvas of [await decode(testMap({ painted: true, grid: size })), await testScan({ painted: true, grid: size, jpeg: 50 })]) {
      const { grid } = measure(canvas);
      if (grid) expect(Math.abs(grid.size - size)).toBeLessThan(0.05);
    }
  });

  it('is found also where the lines are so faint that as much is seen between them', async () => {
    const canvas = await testScan({ painted: true, width: 1_209, height: 1_000, seed: 823, jpeg: 60, grid: 53.154126651806024, from: 3, line: 'rgba(255,255,255,0.15)' });
    const by = 0.6354097237975381;
    expect(measure(resized(canvas, canvas.width * by, canvas.height * by)).grid?.size).toBeCloseTo(33.77, 1);
  });

  it.each([['rgba(255,255,255,0.5)', 128], ['rgba(0,0,0,0.3)', 327]])('is found from 17 pixels on, whatever is beside its lines of %s', async (line, seed) => {
    expect(measure(await testScan({ painted: true, width: 1_686, height: 1_000, seed, jpeg: 40, grid: 17, from: 3, line })).grid?.size).toBe(17);
  });

  it('is found also where something else, which is in doubt, repeats beside its lines', async () => {
    const canvas = await testScan({ painted: true, width: 1_320, height: 1_000, seed: 178, jpeg: 60, grid: 56.495429224207165, from: 3, line: 'rgba(255,255,255,0.15)' });
    expect(measure(canvas).grid?.size).toBeCloseTo(56.5, 1);
  });

  it('is not half as large again when only light edges beside faint lines tell of it', async () => {
    const canvas = await testScan({ painted: true, width: 1_481, height: 1_000, seed: 588, jpeg: 43, grid: 23.11, from: 3, line: 'rgba(0,0,0,0.15)' });
    const { grid } = measure(resized(canvas, 1_481 * 0.54, 540));
    if (grid) expect(Math.abs(grid.size - 23.11 * 0.54)).toBeLessThan(0.1);
  });

  it('is not four times as large where only every fourth line can be told from the blocks of a JPEG', async () => {
    const canvas = await testScan({ painted: true, width: 1_568, height: 1_000, seed: 328, jpeg: 36, grid: 10.794194408133102, from: 9, line: 'rgba(0,0,0,0.15)' });
    const { grid } = measure(resized(canvas, 1_568 * 1.4911849468905407, 1_491.1849468905407));
    if (grid) expect(Math.abs(grid.size - 16.1)).toBeLessThan(0.1);
  });

  it.each([[1_325, 147, 52, 20.43, 0.7792], [1_593, 830, 54, 21.47, 0.7434]])('is not twice as large where every line but the second is lost among the blocks of a JPEG: %d', async (width, seed, jpeg, grid, by) => {
    const canvas = await testScan({ width, height: 1_000, seed, jpeg, grid, from: 3, line: 'rgba(255,255,255,0.6)' });
    const { grid: found } = measure(resized(canvas, width * by, 1_000 * by));
    if (found) expect(Math.abs(found.size - grid * by)).toBeLessThan(0.1);
  });

  it('is still measured when the picture and the blocks of its JPEG were made larger', async () => {
    const canvas = await testScan({ painted: true, width: 1_554, height: 1_000, seed: 75, jpeg: 49, grid: 75, from: 17, thick: 3, line: 'rgba(255,255,255,0.6)' });
    expect(measure(resized(canvas, canvas.width * 1.2823, 1_282)).grid?.size).toBeCloseTo(96.17, 0);
  });

  it.each([1.2, 1.4, 1.6, 0.7])('is not taken from the blocks of a JPEG that was made another size: %d', async (by) => {
    for (const made of [{ painted: true, jpeg: 50 }, { jpeg: 30 }, { painted: true, seed: 5, jpeg: 80 }]) {
      const canvas = await testScan({ width: 1_600, height: 1_200, ...made });
      expect(measure(resized(canvas, 1_600 * by, 1_200 * by)).grid).toBeNull();
    }
  });

  it('is not taken from small tiles in one part, and those do not change what is measured', async () => {
    for (const tiles of [9, 10, 12]) {
      expect((await read({ tiles })).grid).toBeNull();
      expect((await read({ tiles, grid: 60, width: 1_500, height: 1_200 })).grid?.size).toBe(60);
    }
  });

  it('is measured when its lines are light', async () => {
    expect((await read({ grid: 50, from: 12, line: '#eee' })).grid).toEqual({ size: 50, x: 12, y: 12 });
  });

  it('is not there in a picture of one colour', async () => {
    expect(measure(await decode(plain())).grid).toBeNull();
  });
});

describe('a picture', () => {
  it.each([['no picture', Buffer.from('words')], ['one that is broken', png()]])('is refused when it is %s', async (_case, bytes) => {
    await expect(decode(bytes)).rejects.toThrow();
  });

  const sizeOf = async (data: Buffer) => {
    const { width, height } = await loadImage(data);
    return [width, height];
  };

  it('is made small enough for the model, in its own shape, and never larger', async () => {
    const large = await forModel(await decode(testMap({ width: 3_000, height: 1_500 })));
    expect(large.mediaType).toBe('image/jpeg');
    expect(await sizeOf(large.data)).toEqual([1_568, 784]);
    expect(await sizeOf((await forModel(await decode(testMap({ width: 400, height: 300 })))).data)).toEqual([400, 300]);
  });

  it('can be given in parts, each finer than the whole, and none reaches out of it', async () => {
    const canvas = await decode(testMap({ width: 3_000, height: 2_000 }));
    expect(await sizeOf((await forModel(canvas, { x: 450, y: 450, width: 550, height: 550 })).data)).toEqual([1_568, 1_045]);
    expect(await sizeOf((await forModel(canvas, { x: 900, y: 900, width: 550, height: 550 })).data)).toEqual([300, 200]);
  });
});

describe('the picture that is worked on', () => {
  const size = ({ width, height }: Canvas) => [width, height];

  it('is cut to the part that is the map', async () => {
    const canvas = await decode(testMap());
    const { canvas: work, measured } = working(canvas, { x: 100, y: 250, width: 500, height: 500 });
    expect(size(work)).toEqual([500, 400]);
    expect(measured).toMatchObject({ width: 500, height: 400 });
    expect([...work.getContext('2d').getImageData(3, 5, 1, 1).data]).toEqual([...canvas.getContext('2d').getImageData(103, 205, 1, 1).data]);
  });

  it('has squares of 72 pixels when they were larger, and keeps smaller ones', async () => {
    const large = working(await decode(testMap({ width: 3_000, height: 2_400, grid: 150, from: 75 })), null);
    expect(size(large.canvas)).toEqual([1_440, 1_152]);
    expect(large.measured.grid).toEqual({ size: 72, x: expect.closeTo(36, 5) as number, y: expect.closeTo(36, 5) as number });
    const small = working(await decode(testMap({ grid: 40 })), null);
    expect(size(small.canvas)).toEqual([1_000, 800]);
    expect(small.measured.grid?.size).toBe(40);
  });

  it('has the grid that is given in place of the measured one, in thousandths of the width of the part', async () => {
    const canvas = await decode(testMap({ width: 4_000, height: 3_000, grid: 50 }));
    // Of the 2000 pixels of the part a square is 100, and begins at 20 and 60.
    const large = working(canvas, { x: 0, y: 0, width: 500, height: 1_000 }, { size: 50, x: 10, y: 30 });
    expect(size(large.canvas)).toEqual([1_440, 2_160]);
    expect(large.measured).toMatchObject({ width: 1_440, height: 2_160 });
    const near = (n: number) => expect.closeTo(n, 5) as number;
    expect(large.measured.grid).toEqual({ size: near(72), x: near(14.4), y: near(43.2) });
    const small = working(await decode(testMap()), null, { size: 40, x: 5, y: 39 });
    expect(size(small.canvas)).toEqual([1_000, 800]);
    expect(small.measured.grid).toEqual({ size: 40, x: 5, y: 39 });
  });

  it('is never longer than a scene needs', async () => {
    expect(size(working(await decode(testMap({ width: 5_000, height: 2_500 })), null).canvas)).toEqual([4_000, 2_000]);
  });
});

describe('two pictures', () => {
  const same = async (a: Buffer, b: Buffer) => alike(measure(await decode(a)), measure(await decode(b)));

  it.each([
    ['one has a grid', { grid: 72 }],
    ['one has a fine grid', { grid: 25 }],
    ['one is marked', { grid: 72, mark: 'A1 B2' }],
    ['one is smaller', { width: 500, height: 400 }],
    ['one is larger and has a grid', { width: 2_160, height: 1_728, grid: 72 }],
  ])('are of the same map when %s', async (_case, other) => {
    expect(await same(testMap(), testMap(other))).toBe(true);
    expect(await same(testMap({ seed: 3 }, 'jpg'), testMap({ seed: 3, ...other }, 'jpg'))).toBe(true);
  });

  it.each([
    ['they show something else', { seed: 5 }],
    ['one is cut off', { height: 600 }],
  ])('are not of the same map when %s', async (_case, other) => {
    expect(await same(testMap(), testMap(other))).toBe(false);
  });

  it.each(['house', 'tower'] as const)('are not of the same map when they are floors of one %s', async (outline) => {
    for (const [a, b] of [[1, 2], [1, 3], [2, 4], [3, 4], [5, 7]] as const) expect(await same(testFloor(outline, a), testFloor(outline, b))).toBe(false);
    expect(await same(testFloor(outline, 1), testFloor(outline, 1, { width: 700, height: 700 }))).toBe(true);
  });

  it('that are of one colour are not taken for the same map', async () => {
    expect(await same(plain(), plain())).toBe(false);
  });
});
