import { expect, it, vi } from 'vitest';
import { decode, resized } from './picture';
import { sameSquares } from './same';
import { testRoom, testWalls } from './test-map';

vi.setConfig({ testTimeout: 60_000 });

const ROOMS = [...testRoom(2, 2, 6, 5), ...testRoom(6, 3, 10, 8), ...testRoom(3, 6, 5, 9), ...testRoom(13, 2, 20, 8)];
const SIZE = { width: 1_500, height: 700 };
const LARGE = { width: 1_875, height: 875 };
const on = (width: number, size: number) => ({ grid: { size, x: 0, y: 0 }, width });

it.each([2, 4].flatMap((thick) => [[thick, '#222'], [thick, 'rgba(0, 0, 0, 0.35)']] as const))('a map with walls of %d pixels on lines of %s is the same without them, also as a smaller picture or saved with losses', async (thick, line) => {
  const drawn = (size: typeof SIZE, square: number, lines?: number) => testWalls(square, ROOMS, { ...size, thick, frame: true, line, ...(lines && { lines }) });
  const [plain, lined] = [drawn(SIZE, 72), drawn(SIZE, 72, 72)];
  const saved = await decode(lined.toBuffer('image/jpeg', 85));
  const [large, largeLined] = [drawn(LARGE, 72), drawn(LARGE, 72, 72)];
  expect([
    sameSquares(plain, lined, on(1_500, 72)), sameSquares(lined, plain, on(1_500, 72)), sameSquares(plain, saved, on(1_500, 72)),
    sameSquares(resized(large, 1_500, 700), largeLined, on(1_875, 72)), sameSquares(large, resized(largeLined, 1_500, 700), on(1_500, 57.6)),
  ]).toEqual([true, true, true, true, true]);
});
