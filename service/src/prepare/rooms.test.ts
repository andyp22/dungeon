import { describe, expect, it } from 'vitest';
import { type DrawnLabel, type RoomWall, roomFinder, roomsOf, squaresOf, waysFrom } from './rooms';

/** By squares of 100 pixels. */
const line = (x1: number, y1: number, x2: number, y2: number, more: Partial<RoomWall> = {}): RoomWall => ({ c: [x1 * 100, y1 * 100, x2 * 100, y2 * 100], move: 20, door: 0, ds: 0, ...more });
const box = (left: number, top: number, right: number, bottom: number) => [line(left, top, right, top), line(right, top, right, bottom), line(right, bottom, left, bottom), line(left, bottom, left, top)];
const label = (text: string, x: number, y: number): DrawnLabel => ({ text, x: x * 100, y: y * 100 });
const DOOR = { door: 1 } as const;
const LOCKED = { door: 1, ds: 2 } as const;
const SECRET = { door: 2 } as const;

const read = (walls: RoomWall[], labels: DrawnLabel[], columns = 12, rows = 10) => roomsOf({ width: columns * 100, height: rows * 100, gridSize: 100, walls, labels });

/** Two rooms of 4 x 4 side by side, with one wall between them from (5, 1) to (5, 5). */
const two = (between: RoomWall[]) => [line(1, 1, 9, 1), line(9, 1, 9, 5), line(9, 5, 1, 5), line(1, 5, 1, 1), ...between];

describe('the rooms of a map', () => {
  it('are what can be reached from their labels, up to walls and doors', () => {
    const { map, findings } = read(two([line(5, 1, 5, 2), line(5, 2, 5, 3, DOOR), line(5, 3, 5, 5)]), [label('12', 2.5, 2.5), label(' 13. ', 7.2, 3.9)]);
    expect(map.rooms.map(({ label: text, middle }) => ({ text, middle }))).toEqual([{ text: '12', middle: { col: 2, row: 2 } }, { text: '13', middle: { col: 7, row: 3 } }]);
    expect(map.rooms.map((room) => squaresOf(map, room).length)).toEqual([16, 16]);
    expect(squaresOf(map, map.rooms[0]!).slice(0, 5)).toEqual([1, 2, 3, 4].map((col) => ({ col, row: 1 })).concat({ col: 1, row: 2 }));
    expect(map.ways).toEqual([{ between: ['12', '13'], by: 'door', at: { col: 4, row: 2 } }]);
    expect(findings).toEqual([]);
  });

  it('are found for any square', () => {
    const { map } = read(two([line(5, 1, 5, 5)]), [label('12', 2, 2), label('13', 7, 3)]);
    const roomAt = roomFinder(map);
    expect([{ col: 1, row: 1 }, { col: 8, row: 4 }, { col: 0, row: 0 }, { col: -1, row: 3 }, { col: 12, row: 0 }].map(roomAt)).toEqual(['12', '13', undefined, undefined, undefined]);
  });

  it('take no notice of what can be walked past', () => {
    const { map } = read(two([line(5, 1, 5, 5, { move: 0 })]), [label('12', 2, 2)]);
    expect(squaresOf(map, map.rooms[0]!)).toHaveLength(32);
  });

  it('share one open space by which label is nearer to walk to', () => {
    // The wall between them leaves a way at the bottom only.
    const { map, findings } = read(two([line(5, 1, 5, 4)]), [label('1', 4.5, 1.5), label('2', 5.5, 1.5)]);
    expect(map.rooms.map((room) => squaresOf(map, room).length)).toEqual([16, 16]);
    expect(map.ways).toEqual([{ between: ['1', '2'], by: 'open', at: { col: 4, row: 4 } }]);
    expect(findings).toEqual([{ kind: 'one space', labels: ['1', '2'] }]);
  });

  it('leave to a corridor its squares, and that is no remark', () => {
    const { map, findings } = read(two([]), [label('1', 1.5, 2.5), label('-', 8.5, 2.5), label('–', 8.5, 4.5)]);
    expect(map.rooms).toHaveLength(1);
    // The square in the corner is nearer to the second corridor label.
    expect(squaresOf(map, map.rooms[0]!)).toHaveLength(15);
    expect(map.ways).toEqual([{ between: ['1', null], by: 'open', at: expect.any(Object), passages: [1] }]);
    expect(findings).toEqual([]);
  });

  it('say which are reached through one corridor', () => {
    // A corridor from row 5 to 7 under three rooms, the last of which is locked, and a cellar beyond.
    const walls = [...box(0, 0, 12, 9), line(0, 5, 1, 5), line(1, 5, 2, 5, DOOR), line(2, 5, 5, 5), line(5, 5, 6, 5, SECRET), line(6, 5, 9, 5), line(9, 5, 10, 5, LOCKED), line(10, 5, 12, 5),
      line(4, 0, 4, 5), line(8, 0, 8, 5), line(0, 7, 3, 7), line(3, 7, 4, 7, DOOR), line(4, 7, 12, 7)];
    const { map } = read(walls, [label('A1', 2, 2), label('A2', 6, 2), label('A3', 10, 2), label('-', 6, 6)]);
    expect(map.ways).toEqual([
      { between: ['A1', null], by: 'door', at: { col: 1, row: 4 }, passages: [1] },
      { between: ['A2', null], by: 'secret', at: { col: 5, row: 4 }, passages: [1] },
      { between: ['A3', null], by: 'locked', at: { col: 9, row: 4 }, passages: [1] },
      { between: [null, null], by: 'door', at: { col: 3, row: 6 }, passages: [1, 2] },
    ]);
    expect(waysFrom(map, 'a1')).toEqual([{ to: null, passage: 1, by: 'door', at: { col: 1, row: 4 } }]);
    expect(waysFrom(map, 1).map(({ to, by }) => [to, by])).toEqual([['A1', 'door'], ['A2', 'secret'], ['A3', 'locked'], [null, 'door']]);
    expect(waysFrom(map, 2)).toEqual([{ to: null, passage: 1, by: 'door', at: { col: 3, row: 6 } }]);
  });

  it('have one way where a door has two wings, and two where there are two doors', () => {
    const between = (...rows: number[]) => [1, 2, 3, 4].map((row) => line(5, row, 5, row + 1, rows.includes(row) ? DOOR : {}));
    const labels = [label('1', 2, 2), label('2', 7, 2)];
    expect(read(two(between(2, 3)), labels).map.ways).toHaveLength(1);
    expect(read(two(between(1, 4)), labels).map.ways).toHaveLength(2);
  });

  it('are right where walls run through the middle of squares, or slant', () => {
    const { map, findings } = read(two([line(5.5, 1, 5.5, 2.5), line(5.5, 2.5, 5.5, 3.5, DOOR), line(5.5, 3.5, 5.5, 5)]), [label('1', 2, 2), label('2', 8, 2)]);
    expect(map.rooms.map((room) => squaresOf(map, room).length).reduce((a, b) => a + b)).toBe(32);
    expect(map.ways).toMatchObject([{ between: ['1', '2'], by: 'door' }]);
    expect(findings).toEqual([]);
    const slanted = read([...box(0, 0, 10, 10), line(0, 0, 4, 4), line(4, 4, 6, 6, DOOR), line(6, 6, 10, 10)], [label('1', 8, 2), label('2', 2, 8)]);
    expect(slanted.map.ways).toMatchObject([{ between: ['1', '2'], by: 'door' }]);
  });

  it('go by the side of the wall that the label is on, where it runs through its square', () => {
    const { map } = read(two([line(5.7, 1, 5.7, 5)]), [label('1', 5.85, 2.5), label('2', 5.3, 2.5)]);
    expect(map.rooms.map(({ middle }) => middle)).toEqual([{ col: 6, row: 2 }, { col: 5, row: 2 }]);
  });

  it('have each a place to stand, though two labels are in one square', () => {
    const { map } = read(two([]), [label('1', 2.2, 2.2), label('2', 2.6, 2.6)]);
    const [one, other] = map.rooms;
    expect(one!.middle).toEqual({ col: 2, row: 2 });
    expect(other!.middle).not.toEqual(one!.middle);
    expect(roomFinder(map)(other!.middle)).toBe('2');
  });
});

describe('the labels', () => {
  it('may be there once, but for that of a corridor', () => {
    const { findings, map } = read(box(1, 1, 9, 5), [label('12a', 2, 2), label('12A.', 4, 2), label('-', 6, 2), label('-', 7, 2), label('12', 8, 4), label('Start', 0.5, 0.5), label('start', 0.5, 9)]);
    expect(findings.filter(({ kind }) => kind === 'twice')).toEqual([{ kind: 'twice', label: '12a' }, { kind: 'twice', label: 'start' }]);
    expect(map.rooms.map(({ label: text }) => text)).toEqual(['12a', '12']);
  });

  it('say where the party begins, which is no room and takes no squares', () => {
    const { map, findings } = read(two([]), [label('1', 2, 2), label(' START ', 8.5, 4.5)]);
    expect(map.start).toEqual({ col: 8, row: 4 });
    expect(squaresOf(map, map.rooms[0]!)).toHaveLength(32);
    expect(findings).toEqual([]);
  });

  it('are a problem on a wall, on a door or outside, and nothing without words', () => {
    const { findings, map } = read(two([line(5, 1, 5, 3), line(5, 3, 5, 5, DOOR)]), [label('1', 5, 2.3), label('2', 5.01, 4), label('3', 12.5, 2), label('start', -1, 2), label('  ', 3, 3), label('4', 2, 2), label('5', 7, 2)]);
    expect(findings).toEqual(['1', '2', '3', 'start'].map((text) => ({ kind: 'misplaced', label: text })));
    expect(map.start).toBeUndefined();
  });
});

describe('a space without a label', () => {
  const kinds = (walls: RoomWall[], labels: DrawnLabel[]) => read(walls, labels).findings;

  it('is remarked on, with the rooms beside it', () => {
    expect(kinds(two([line(5, 1, 5, 5)]), [label('1', 2, 2)])).toEqual([{ kind: 'no label', beside: ['1'], at: { col: 5, row: 1 } }]);
    // A small one, but with a door.
    expect(kinds([line(1, 1, 5, 1), line(5, 2, 5, 5), line(5, 5, 1, 5), line(1, 5, 1, 1), line(5, 1, 6, 1), line(6, 1, 6, 3), line(6, 3, 5, 3), line(5, 1, 5, 2, DOOR)], [label('1', 2, 2)])).toMatchObject([{ kind: 'no label', beside: ['1'] }]);
  });

  it('is not when it is a pillar, a sliver, the outside, or marked as no room', () => {
    expect(kinds([...box(1, 1, 9, 9), ...box(3, 3, 5, 5), ...box(6, 2, 7, 8)], [label('1', 2, 2)])).toEqual([]);
    expect(kinds(two([line(5, 1, 5, 5)]), [label('1', 2, 2), label('-', 7, 2)])).toEqual([]);
    expect(kinds(two([line(5, 1, 5, 5)]), [label('1', 2, 2), label('start', 7, 2)])).toEqual([]);
  });
});

it('is quick on the largest map with many walls, and small to store', () => {
  // Rooms of 8 x 8 squares, each side in pieces, with doors between them.
  const walls: RoomWall[] = [];
  const labels: DrawnLabel[] = [];
  for (let row = 0; row < 40; row++) for (let col = 0; col < 40; col++) {
    const [x, y] = [col * 8, row * 8];
    walls.push(line(x, y, x + 3, y), line(x + 3, y, x + 4, y, DOOR), line(x + 4, y, x + 8, y), line(x, y, x, y + 3), line(x, y + 3, x, y + 4, DOOR), line(x, y + 4, x, y + 8));
    labels.push(label(`${row * 40 + col + 1}`, x + 4.5, y + 4.5));
  }
  const start = performance.now();
  const { map, findings } = read(walls, labels, 320, 320);
  expect(performance.now() - start).toBeLessThan(1_500);
  expect(findings).toEqual([]);
  expect(map.rooms).toHaveLength(1_600);
  expect(map.ways).toHaveLength(2 * 40 * 39);
  expect(JSON.stringify(map.rooms).length).toBeLessThan(250_000);
});
