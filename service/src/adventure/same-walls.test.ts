import { expect, it, vi } from 'vitest';
import { decode, resized } from './picture';
import { sameMap, sameSquares } from './same';
import { testDrawing, testMap, testRoom, testWalls } from './test-map';

// Pictures with thin walls that lie on the lines.
vi.setConfig({ testTimeout: 60_000 });

const SIZE = { width: 2_000, height: 1_600 };
const THERE = [...testRoom(4, 3, 9, 8), ...testRoom(12, 5, 20, 14), ...testRoom(3, 12, 8, 17)];
const on = (width: number, size: number) => ({ grid: { size, x: 0, y: 0 }, width });

it('two are never one when only the other has walls there, or lines on every second one', () => {
  const lined = testWalls(72, THERE, { ...SIZE, thick: 4, frame: true, lines: 72, line: 'rgba(0, 0, 0, 0.35)' });
  expect(sameSquares(testWalls(72, [], { ...SIZE, thick: 4, frame: true }), lined, on(2_000, 72))).toBe(false);
  expect(sameSquares(testWalls(72, THERE, { ...SIZE, thick: 4, frame: true, lines: 144 }), lined, on(2_000, 72))).toBe(false);
});

it('two are never one when the walls are only round small rooms of another shade', () => {
  const closets = [[2, 2], [5, 3], [8, 6], [3, 8]].flatMap(([x, y]) => testRoom(x!, y!, x! + 1, y! + 1));
  const map = testWalls(144, closets, { ...SIZE, thick: 2, frame: true, floor: '#a8a090' });
  const other = testWalls(72, [], { ...SIZE, thick: 2, frame: true, lines: 72 });
  // The floors differ as well. Here only the walls are looked at.
  const ctx = other.getContext('2d');
  const floors = testWalls(144, closets, { ...SIZE, thick: 0, frame: true, floor: '#a8a090' });
  ctx.drawImage(floors, 0, 0);
  ctx.fillStyle = '#222';
  for (let at = 0; at < 2_000; at += 72) for (const [x, y, w, h] of [[at, 0, 1, 1_600], [0, at, 2_000, 1]] as const) ctx.fillRect(x, y, w, h);
  expect(sameSquares(map, other, on(2_000, 72))).toBe(false);
});

it.each([50, 70, 72])('two are one when it is the same map with squares of %d, and the one without lines was saved with losses', async (size) => {
  const saved = await decode(testWalls(size, THERE, { ...SIZE, thick: 4 }).toBuffer('image/jpeg', 75));
  expect(sameMap(saved, testWalls(size, THERE, { ...SIZE, thick: 4, lines: size, line: 'rgba(0, 0, 0, 0.35)' }), [on(2_000, size)])).toBe(true);
});

it.each([[100, '#000'], [140, '#000'], [100, 'rgba(0, 0, 0, 0.45)'], [140, 'rgba(255, 255, 255, 0.5)']] as const)('two are one when it is one painting with lines every %d pixels of %s, smaller and saved with losses', async (grid, line) => {
  const made = { width: 2_400, height: 1_920, seed: 3, painted: true };
  const lined = await decode(testMap({ ...made, grid, line, thick: 2 }, 'jpg'));
  expect(sameMap(resized(testDrawing(made), 1_700, 1_360), lined, [on(2_400, grid)])).toBe(true);
});
