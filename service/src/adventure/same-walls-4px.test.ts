import { expect, it, vi } from 'vitest';
import { sameSquares } from './same';
import { testRoom, testWalls } from './test-map';

vi.setConfig({ testTimeout: 60_000 });

const HERE = [...testRoom(2, 2, 6, 5), ...testRoom(6, 3, 10, 8), ...testRoom(3, 6, 5, 9)];
const THERE = [...testRoom(4, 3, 9, 8), ...testRoom(12, 5, 20, 14), ...testRoom(3, 12, 8, 17)];

// All walls of the one lie on lines of the other. Those of walls of 2 pixels are in a file of their own, so that both run side by side.
it.each([[140, 70], [144, 72], [120, 60], [120, 40], [100, 50]])('two maps with walls of 4 pixels are never one, with squares of %d and of %d', (own, others) => {
  const size = { width: 1_500, height: Math.ceil(9.3 * own) };
  const on = { grid: { size: others, x: 0, y: 0 }, width: size.width };
  for (const [i, { frame, line, of }] of [
    { frame: false, line: 'rgba(0, 0, 0, 0.35)', of: 1 },
    { frame: true, line: '#222', of: 1 },
    { frame: true, line: '#222', of: 2 },
  ].entries()) {
    const map = testWalls(own, HERE, { ...size, thick: 4, frame });
    // Whether the other has walls of its own, or none.
    for (const walls of [THERE, []]) {
      const other = testWalls(others, walls, { ...size, thick: 4, frame, lines: others, line, of });
      expect([frame, line, of, walls.length, sameSquares(map, other, on)]).toEqual([frame, line, of, walls.length, false]);
      // They are compared in the same way in the other direction, as both are of one size. So once is enough.
      if (!i && walls.length) expect(sameSquares(other, map, on)).toBe(false);
    }
  }
});
