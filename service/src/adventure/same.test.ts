import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it, vi } from 'vitest';
import { cut, decode, resized } from './picture';
import { sameMap, sameSquares } from './same';
import { testDrawing, testFloor, testMap, testPlan, testRooms } from './test-map';

// The pictures are as large as real ones.
vi.setConfig({ testTimeout: 30_000 });

const same = async (a: Buffer, b: Buffer) => {
  return sameMap(await decode(a), await decode(b));
};

describe('two pictures are surely one map', () => {
  it.each([
    ['one has letters', testPlan(1, { mark: 'A1' })],
    ['one is larger', testPlan(1, { side: 2_600 })],
    ['one was saved with losses', testPlan(1, { mark: '7' }, 'jpg')],
  ])('when %s', async (_case, other) => {
    expect(await same(testPlan(1), other)).toBe(true);
  });

  it('when there are many colours, and one is of another size and saved with losses', async () => {
    const large = { width: 2_400, height: 1_920 };
    expect(await same(testMap(large), testMap({ width: 2_000, height: 1_600, mark: 'B' }, 'jpg'))).toBe(true);
  });
});

describe('two pictures of which one has a grid', () => {
  const lines = (size: number) => ({ grid: { size, x: 0, y: 0 }, width: 2_000 });
  const plain = testPlan(1);

  it('are one map if all that differs are its lines, and these are given', async () => {
    const [one, gridded] = [await decode(plain), await decode(testPlan(1, { grid: 50 }))];
    expect(sameMap(one, gridded)).toBe(false);
    expect(sameMap(one, gridded, [lines(50)])).toBe(true);
    expect(sameMap(gridded, one, [lines(50)])).toBe(true);
    // As it was measured on a smaller copy.
    expect(sameMap(one, gridded, [{ grid: { size: 25, x: 0, y: 0 }, width: 1_000 }])).toBe(true);
    expect(sameMap(one, gridded, [lines(47)])).toBe(false);
  });

  it('are one map also when the one with lines was saved with losses', async () => {
    expect(sameMap(await decode(plain), await decode(testPlan(1, { grid: 72 }, 'jpg')), [lines(72)])).toBe(true);
  });

  // The lines cut a wall into pieces, each no longer than a square, and small squares have lines nearly everywhere.
  it.each([0.002, 0.004, 0.007])('are two if they are floors with inner walls of %d of the width, however small the squares are', async (wall) => {
    const one = await decode(testPlan(1, { wall }));
    for (const size of [8, 12, 17, 20, 24, 30, 36, 40, 50, 60, 72, 100]) {
      expect([size, sameMap(one, await decode(testPlan(2, { wall, grid: size })), [lines(size)])]).toEqual([size, false]);
    }
  });

  it('are two if more than that differs', async () => {
    expect(sameMap(await decode(plain), await decode(testPlan(2, { grid: 50 })), [lines(50)])).toBe(false);
    expect(sameMap(await decode(testMap({ width: 2_000, height: 1_600 })), await decode(testMap({ width: 2_000, height: 1_600, seed: 2, grid: 50 })), [lines(50)])).toBe(false);
  });
});

describe('two pictures may be two maps', () => {
  it.each([0.002, 0.004, 0.007])('when only inner walls of %d of the width differ', async (wall) => {
    const [first, second, saved] = [await decode(testPlan(1, { wall })), await decode(testPlan(2, { wall })), await decode(testPlan(3, { wall, side: 1_600, mark: 'A1' }, 'jpg'))];
    for (const [a, b] of [[first, second], [second, first], [first, saved], [saved, second]] as const) expect(sameMap(a, b)).toBe(false);
  });

  it('when a wall is hardly of another colour than the floor', async () => {
    const [one, other] = [await decode(testPlan(1)), await decode(testPlan(1))];
    const ctx = other.getContext('2d');
    ctx.fillStyle = '#c09d6b';
    ctx.fillRect(1_200, 500, 8, 300);
    expect(sameMap(one, other)).toBe(false);
  });

  it('when a wall that differs is no longer than a word, but thin', async () => {
    const [one, other] = [await decode(testPlan(1)), await decode(testPlan(1))];
    other.getContext('2d').fillRect(1_200, 500, 8, 60);
    expect(sameMap(one, other)).toBe(false);
  });

  it('when much differs in small spots', async () => {
    const other = await decode(testPlan(1));
    const ctx = other.getContext('2d');
    for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) ctx.fillRect(x * 100 + 30, y * 100 + 30, 40, 40);
    expect(sameMap(await decode(testPlan(1)), other)).toBe(false);
  });

  it('when they are other floors, of another shape, too small to tell or of one colour', async () => {
    const size = { width: 2_000, height: 2_000 };
    expect(await same(testFloor('tower', 1, size), testFloor('tower', 2, size))).toBe(false);
    const plan = await decode(testPlan(1));
    expect(sameMap(plan, cut(plan, { x: 0, y: 0, width: 2_000, height: 1_900 }))).toBe(false);
    expect(await same(testPlan(1, { side: 1_200 }), testPlan(1, { side: 1_200 }))).toBe(false);
    expect(sameMap(createCanvas(2_000, 2_000), createCanvas(2_000, 2_000))).toBe(false);
  });
});

describe('the squares of one picture are those of another', () => {
  const on = (width: number, size: number) => ({ grid: { size, x: 0, y: 0 }, width });

  it('when it is the same map without the lines, also as a smaller picture', async () => {
    const [plain, gridded] = [await decode(testPlan(1)), await decode(testPlan(1, { grid: 72 }))];
    expect(sameSquares(plain, gridded, on(2_000, 72))).toBe(true);
    expect(sameSquares(resized(plain, 1_600, 1_600), gridded, on(2_000, 72))).toBe(true);
    expect(sameSquares(plain, resized(gridded, 1_600, 1_600), on(1_600, 57.6))).toBe(true);
    const [painting, lined] = [{ width: 2_000, height: 1_600 }, { width: 2_000, height: 1_600, grid: 72 }].map((made) => testDrawing(made));
    expect(sameSquares(painting!, lined!, on(2_000, 72))).toBe(true);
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

  describe('with thin walls that lie on the lines', () => {
    type Wall = [x1: number, y1: number, x2: number, y2: number];
    /** Walls on paper, given in squares, and with `lines` the lines of other squares. */
    const drawn = (square: number, walls: Wall[], { thick, frame, lines, line = '#222', of = 1, floor }: { thick: number; frame?: boolean; lines?: number; line?: string; of?: number; floor?: string }) => {
      const canvas = createCanvas(2_000, 1_600);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#e8e0cc';
      ctx.fillRect(0, 0, 2_000, 1_600);
      if (floor) {
        ctx.fillStyle = floor;
        for (let n = 0; n < walls.length; n += 4) ctx.fillRect(walls[n]![0] * square, walls[n]![1] * square, (walls[n]![2] - walls[n]![0]) * square, (walls[n + 1]![3] - walls[n]![1]) * square);
      }
      ctx.fillStyle = line;
      for (let at = 0; lines && at < 2_000; at += lines) for (const [x, y, w, h] of [[at, 0, of, 1_600], [0, at, 2_000, of]] as const) ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#222';
      for (const [x1, y1, x2, y2] of walls) ctx.fillRect(x1 * square, y1 * square, (x2 - x1) * square + thick, (y2 - y1) * square + thick);
      if (frame) for (const [x, y, w, h] of [[10, 10, 1_980, 6], [10, 1_584, 1_980, 6], [10, 10, 6, 1_580], [1_984, 10, 6, 1_580]] as const) ctx.fillRect(x, y, w, h);
      return canvas;
    };
    const box = (x1: number, y1: number, x2: number, y2: number): Wall[] => [[x1, y1, x2, y1], [x1, y2, x2, y2], [x1, y1, x1, y2], [x2, y1, x2, y2]];
    const [HERE, THERE] = [[...box(2, 2, 6, 5), ...box(6, 3, 10, 8), ...box(3, 6, 5, 9)], [...box(4, 3, 9, 8), ...box(12, 5, 20, 14), ...box(3, 12, 8, 17)]];
    const PAIRS = [[140, 70], [144, 72], [120, 60], [120, 40], [100, 50]] as const;
    const LINES = [['#222', 1], ['#222', 2], ['rgba(0, 0, 0, 0.35)', 1]] as const;

    it.each(PAIRS)('never when it is another map, of squares of %d and not %d', (own, others) => {
      for (const [thick, frame, [line, of]] of [[2, false, LINES[0]], [2, true, LINES[1]], [2, true, LINES[2]], [4, false, LINES[2]], [4, true, LINES[0]], [4, true, LINES[1]]] as const) {
        const map = drawn(own, HERE, { thick, frame });
        // Whether the other has walls of its own, or none.
        for (const walls of [THERE, []]) {
          const other = drawn(others, walls, { thick, frame, lines: others, line, of });
          expect([thick, frame, line, of, walls.length, sameSquares(map, other, on(2_000, others)), sameSquares(other, map, on(2_000, others))]).toEqual([thick, frame, line, of, walls.length, false, false]);
        }
      }
    }, 120_000);

    it('never when only the other has walls there, or lines on every second one', () => {
      const lined = drawn(72, THERE, { thick: 4, frame: true, lines: 72, line: 'rgba(0, 0, 0, 0.35)' });
      expect(sameSquares(drawn(72, [], { thick: 4, frame: true }), lined, on(2_000, 72))).toBe(false);
      expect(sameSquares(drawn(72, THERE, { thick: 4, frame: true, lines: 144 }), lined, on(2_000, 72))).toBe(false);
    });

    it('never when the walls are only round small rooms of another shade', () => {
      const closets = [[2, 2], [5, 3], [8, 6], [3, 8]].flatMap(([x, y]) => box(x!, y!, x! + 1, y! + 1));
      const map = drawn(144, closets, { thick: 2, frame: true, floor: '#a8a090' });
      const other = drawn(72, [], { thick: 2, frame: true, lines: 72 });
      // The floors differ as well. Here only the walls are looked at.
      const ctx = other.getContext('2d');
      const floors = drawn(144, closets, { thick: 0, frame: true, floor: '#a8a090' });
      ctx.drawImage(floors, 0, 0);
      ctx.fillStyle = '#222';
      for (let at = 0; at < 2_000; at += 72) for (const [x, y, w, h] of [[at, 0, 1, 1_600], [0, at, 2_000, 1]] as const) ctx.fillRect(x, y, w, h);
      expect(sameSquares(map, other, on(2_000, 72))).toBe(false);
    });

    it.each([50, 70, 72])('when it is the same map with squares of %d, and the one without lines was saved with losses', async (size) => {
      const saved = await decode(drawn(size, THERE, { thick: 4 }).toBuffer('image/jpeg', 75));
      expect(sameMap(saved, drawn(size, THERE, { thick: 4, lines: size, line: 'rgba(0, 0, 0, 0.35)' }), [on(2_000, size)])).toBe(true);
    });

    it.each([[100, '#000'], [140, '#000'], [100, 'rgba(0, 0, 0, 0.45)'], [140, 'rgba(255, 255, 255, 0.5)']] as const)('when it is one painting with lines every %d pixels of %s, smaller and saved with losses', async (grid, line) => {
      const made = { width: 2_400, height: 1_920, seed: 3, painted: true };
      const lined = await decode(testMap({ ...made, grid, line, thick: 2 }, 'jpg'));
      expect(sameMap(resized(testDrawing(made), 1_700, 1_360), lined, [on(2_400, grid)])).toBe(true);
    });

    it.each([2, 4])('when it is the same map with walls of %d pixels, also as a smaller picture or saved with losses', async (thick) => {
      for (const [line, of] of [LINES[0], LINES[2]]) {
        const [plain, lined] = [drawn(72, THERE, { thick, frame: true }), drawn(72, THERE, { thick, frame: true, lines: 72, line, of })];
        const saved = await decode(lined.toBuffer('image/jpeg', 85));
        expect([
          sameSquares(plain, lined, on(2_000, 72)), sameSquares(lined, plain, on(2_000, 72)), sameSquares(plain, saved, on(2_000, 72)),
          sameSquares(resized(plain, 1_600, 1_280), lined, on(2_000, 72)), sameSquares(plain, resized(lined, 1_600, 1_280), on(1_600, 57.6)),
        ]).toEqual([true, true, true, true, true]);
      }
    }, 120_000);
  });

  // By how much each side is cut, in pixels. A tenth of a square is 7.2.
  it.each([[3, 0], [6, 6], [8, 0], [0, 8], [12, 4]])('only to within a tenth of a square when it was cropped by %d and %d', async (left, right) => {
    const pairs = [[await decode(testPlan(1)), await decode(testPlan(1, { grid: 72 }))], [testDrawing({ width: 2_000, height: 2_000 }), testDrawing({ width: 2_000, height: 2_000, grid: 72 })]] as const;
    for (const [plain, gridded] of pairs) {
      const cropped = cut(plain, { x: left, y: left, width: 2_000 - left - right, height: 2_000 - left - right });
      if (sameSquares(cropped, gridded, on(2_000, 72))) expect(Math.max(left, right)).toBeLessThanOrEqual(7.2);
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
