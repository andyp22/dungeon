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
    const { map, findings, floor } = read(two([]), [label('1', 1.5, 2.5), label('-', 8.5, 2.5), label('–', 8.5, 4.5)]);
    expect(map.rooms).toHaveLength(1);
    // The square in the corner is nearer to the second corridor label.
    expect(squaresOf(map, map.rooms[0]!)).toHaveLength(15);
    // All of the space in the walls but for those. What lies outside has no label.
    const sure = [...floor.kinds.keys()].filter((at) => floor.kinds[at] === 'joined');
    expect(sure).toHaveLength(32);
    expect(sure).toContain(2 * 12 + 8);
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

  it.each([0, 0.2, -0.3])('are joined by a narrow corridor that slants (%f squares off the middles)', (off) => {
    // Of 5 feet, from the corner of one room to that of the other.
    const side = Math.SQRT1_2;
    const walls = [
      line(0, 0, 3, 0), line(0, 0, 0, 3), line(3, 0, 3, 3 - side + off), line(0, 3, 3 - side - off, 3),
      line(3, 3 - side + off, 7 + side - off, 7), line(3 - side - off, 3, 7, 7 + side + off),
      line(7 + side - off, 7, 10, 7), line(7, 7 + side + off, 7, 10), line(10, 7, 10, 10), line(7, 10, 10, 10),
    ];
    const { map, findings } = read(walls, [label('1', 1.5, 1.5), label('2', 8.5, 8.5), label('-', 5 - off / 2, 5 + off / 2)]);
    expect(map.ways.map(({ between, by }) => [between, by])).toEqual([[['1', null], 'open'], [['2', null], 'open']]);
    expect(findings).toEqual([{ kind: 'one space', labels: ['1', '2'] }]);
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
  it('that are the same are one room in several places, with all their squares and ways', () => {
    // Two cabins on both sides of a passage, each with its door, and a hold that is open to the passage at both its ends.
    const walls = [...box(0, 0, 12, 9), line(3, 0, 3, 1), line(3, 1, 3, 2, DOOR), line(3, 2, 3, 9), line(9, 0, 9, 6), line(9, 6, 9, 7, SECRET), line(9, 7, 9, 9)];
    const { map, findings } = read(walls, [label('2.', 10.5, 7.5), label('-', 6, 4), label('2', 1.5, 3.5)], 12, 9);
    expect(map.rooms).toHaveLength(1);
    expect(map.rooms[0]).toMatchObject({ label: '2', middle: { col: 1, row: 3 } });
    expect(squaresOf(map, map.rooms[0]!)).toHaveLength(54);
    expect([{ col: 0, row: 0 }, { col: 11, row: 8 }, { col: 5, row: 5 }].map(roomFinder(map))).toEqual(['2', '2', undefined]);
    expect(map.ways).toEqual([
      { between: ['2', null], by: 'door', at: { col: 2, row: 1 }, passages: [1] },
      { between: ['2', null], by: 'secret', at: { col: 9, row: 6 }, passages: [1] },
    ]);
    expect(findings).toEqual([{ kind: 'places', label: '2', count: 2 }]);
  });

  it('that are the same have each their open way, also in one space with another room between them', () => {
    const { map, findings } = read(box(1, 1, 10, 3), [label('1', 1.5, 1.5), label('2', 5.5, 1.5), label('1', 9.5, 1.5)]);
    expect(map.ways.map(({ between, by, at }) => [between, by, at.col])).toEqual([[['1', '2'], 'open', 3], [['1', '2'], 'open', 8]]);
    expect(findings).toEqual([{ kind: 'places', label: '1', count: 2 }, { kind: 'one space', labels: ['1', '2'] }]);
  });

  it('that are the same in one room are no remark, and a door between two places of one room leads nowhere else', () => {
    const { map, findings } = read(two([line(5, 1, 5, 5)]), [label('1', 2, 2), label('1', 2.2, 2.2), label('1', 4, 4), label('-', 7, 2)]);
    expect([map.rooms.length, map.ways, findings]).toEqual([1, [], []]);
    const halves = read(two([line(5, 1, 5, 2, DOOR), line(5, 2, 5, 5)]), [label('1', 2, 2), label('1', 7, 2)]);
    expect([halves.map.rooms.length, halves.map.ways, halves.findings]).toEqual([1, [], [{ kind: 'places', label: '1', count: 2 }]]);
  });

  it('of the start may be there once, that of a room or corridor more often', () => {
    const { findings, map } = read(box(1, 1, 9, 5), [label('12a', 2, 2), label('12A.', 4, 2), label('-', 6, 2), label('-', 7, 2), label('12', 8, 4), label('Start', 0.5, 0.5), label('start', 0.5, 9)]);
    expect(findings.filter(({ kind }) => kind === 'twice')).toEqual([{ kind: 'twice', label: 'start' }]);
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
