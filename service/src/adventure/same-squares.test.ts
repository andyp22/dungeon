import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import { cut, decode, resized } from './picture';
import { sameSquares } from './same';
import { testDrawing, testPlan, testRooms } from './test-map';

vi.setConfig({ testTimeout: 60_000 });

describe('the squares of one picture are those of another', () => {
  const on = (width: number, size: number) => ({ grid: { size, x: 0, y: 0 }, width });

  it('when it is the same map without the lines, also as a smaller picture', async () => {
    const [plain, gridded] = [await decode(testPlan(1, { side: 1_875 })), await decode(testPlan(1, { side: 1_875, grid: 72 }))];
    expect(sameSquares(resized(plain, 1_500, 1_500), gridded, on(1_875, 72))).toBe(true);
    expect(sameSquares(plain, resized(gridded, 1_500, 1_500), on(1_500, 57.6))).toBe(true);
    expect(sameSquares(await decode(testPlan(1, { side: 1_500 })), await decode(testPlan(1, { side: 1_500, grid: 72 })), on(1_500, 72))).toBe(true);
    const [painting, lined] = [{}, { grid: 72 }].map((made) => testDrawing({ width: 1_500, height: 1_200, ...made }));
    expect(sameSquares(painting!, lined!, on(1_500, 72))).toBe(true);
  });

  it('when both are as large to the pixel, though all is drawn in one part, but not when each lost another edge', () => {
    const rooms = { rooms: [[2, 2, 8, 8], [9, 2, 15, 8]] as [number, number, number, number][], scale: 1.8 };
    const [plain, gridded] = [testRooms(rooms), testRooms({ ...rooms, lines: true })];
    expect(sameSquares(plain, gridded, on(1_728, 72))).toBe(true);
    const part = { width: 1_718, height: 1_080, y: 0 };
    expect(sameSquares(cut(plain, { x: 10, ...part }), cut(gridded, { x: 0, ...part }), on(1_718, 72))).toBe(false);
  });

  it('never when it is another plan on the same paper, or one of so small squares that nobody can tell', async () => {
    const plain = await decode(testPlan(1));
    expect(sameSquares(plain, await decode(testPlan(2, { grid: 70 })), on(2_000, 70))).toBe(false);
    expect(sameSquares(plain, await decode(testPlan(1, { grid: 30 })), on(2_000, 30))).toBe(false);
  });

  const SIDE = 1_520;
  const uncut = (async () => [
    [await decode(testPlan(1, { side: SIDE })), await decode(testPlan(1, { side: SIDE, grid: 72 }))],
    [testDrawing({ width: SIDE, height: SIDE }), testDrawing({ width: SIDE, height: SIDE, grid: 72 })],
  ] as const)();
  // By how much each side is cut, in pixels. A tenth of a square is 7.2.
  it.each([[3, 0], [6, 6], [8, 0], [0, 8], [12, 4]])('only to within a tenth of a square when it was cropped by %d and %d', async (left, right) => {
    const pairs = await uncut;
    for (const [plain, gridded] of pairs) {
      const cropped = cut(plain, { x: left, y: left, width: SIDE - left - right, height: SIDE - left - right });
      if (sameSquares(cropped, gridded, on(SIDE, 72))) expect(Math.max(left, right)).toBeLessThanOrEqual(7.2);
      else expect(Math.max(left, right)).toBeGreaterThan(0);
    }
  });

  it('not when all that is drawn is so near to one place that a crop would not be seen', () => {
    const paper = () => {
      const canvas = createCanvas(2_000, 2_000);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#eee';
      ctx.fillRect(0, 0, 2_000, 2_000);
      ctx.fillStyle = '#222';
      ctx.fillRect(100, 100, 60, 60);
      return canvas;
    };
    expect(sameSquares(paper(), resized(paper(), 1_600, 1_600), on(2_000, 72))).toBe(false);
  });
});
