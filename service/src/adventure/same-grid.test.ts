import { describe, expect, it, vi } from 'vitest';
import { decode } from './picture';
import { sameMap } from './same';
import { testMap, testPlan } from './test-map';

vi.setConfig({ testTimeout: 60_000 });

describe('two pictures of which one has a grid', () => {
  const side = 1_500;
  const lines = (size: number) => ({ grid: { size, x: 0, y: 0 }, width: side });
  const plain = testPlan(1, { side });

  it('are one map if all that differs are its lines, and these are given', async () => {
    const [one, gridded] = [await decode(plain), await decode(testPlan(1, { side, grid: 50 }))];
    expect(sameMap(one, gridded)).toBe(false);
    expect(sameMap(one, gridded, [lines(50)])).toBe(true);
    expect(sameMap(gridded, one, [lines(50)])).toBe(true);
    // As it was measured on a smaller copy.
    expect(sameMap(one, gridded, [{ grid: { size: 25, x: 0, y: 0 }, width: 750 }])).toBe(true);
    expect(sameMap(one, gridded, [lines(47)])).toBe(false);
  });

  it('are one map also when the one with lines was saved with losses', async () => {
    expect(sameMap(await decode(plain), await decode(testPlan(1, { side, grid: 72 }, 'jpg')), [lines(72)])).toBe(true);
  });

  // The lines cut a wall into pieces, each no longer than a square, and small squares have lines nearly everywhere.
  it.each([0.002, 0.004, 0.007])('are two if they are floors with inner walls of %d of the width, however small the squares are', async (wall) => {
    const one = await decode(testPlan(1, { wall, side }));
    for (const size of [8, 12, 17, 20, 24, 30, 36, 40, 50, 60, 72, 100]) {
      expect([size, sameMap(one, await decode(testPlan(2, { wall, side, grid: size })), [lines(size)])]).toEqual([size, false]);
    }
  });

  it('are two if more than that differs', async () => {
    expect(sameMap(await decode(plain), await decode(testPlan(2, { side, grid: 50 })), [lines(50)])).toBe(false);
    expect(sameMap(await decode(testMap({ width: side, height: 1_200 })), await decode(testMap({ width: side, height: 1_200, seed: 2, grid: 50 })), [lines(50)])).toBe(false);
  });
});
