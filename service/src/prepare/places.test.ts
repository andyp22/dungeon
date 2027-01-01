import { describe, expect, it } from 'vitest';
import { type DrawnPlace, readName, runsFrom, startOf } from './places';
import { type RoomWall, roomsOf } from './rooms';

describe('the name of a place', () => {
  const read = (name: string, here = ['2', '2A', '2C', 'old mill', 'old mill loft'], elsewhere: string[] = []) => readName(name, here, elsewhere);

  it.each<[string, string | undefined, string]>([
    ['2A Tables', '2A', 'Tables'], ['2a: tables', '2A', 'tables'], ['2A', '2A', ''], ['2 Tables', '2', 'Tables'], ['2. Tables', '2', 'Tables'], ['Old Mill Loft ladder', 'old mill loft', 'ladder'],
    // No room of this map, or no label at all.
    ['3B Tables', undefined, '3B Tables'], ['2ABC', undefined, '2ABC'], ['2nd table', undefined, '2nd table'], ['Tables 2A', undefined, 'Tables 2A'],
  ])('has the label of its room at the front, if that is on this map: %s', (name, room, rest) => {
    const found = read(name);
    expect([found.room, found.rest]).toEqual([room, rest]);
  });

  it.each<[string, string | undefined]>([
    ['2A Stairs to 2C', '2C'], ['2A stairs TO 2c', '2C'], ['To 2C.', '2C'], ['Hatch (to 2C)', '2C'], ['2A Stairs to 4E', '4E'], ['Ladder to B2', 'B2'], ['Ladder to 12', '12'], ['Path to the top to 2C', '2C'],
    ['2A Stairs to 2C (upper floor)', '2C'], ['2A Stairs to the 2C', '2C'], ['2A Stairs to room 2C', '2C'], ['Stairs (to the Room 4E)', '4E'], ['Path to the old mill (ruin)', 'old mill'], ['Path to the quays', undefined], ['Stairs to 2C and 2D', undefined],
    ['Path to old mill', 'old mill'], ['Path to the quay', 'The Quay'], ['Way to tower to sky', 'tower to sky'],
    ['Door to nowhere', undefined], ['Ladder to', undefined], ['Potato 2C', undefined], ['Access to 100 gold', undefined], ['Into 2C', undefined], ['To be or not', undefined],
  ])('tells where a way leads at its end, if that is a label: %s', (name, to) => {
    expect(read(name, undefined, ['The Quay', 'tower to sky']).to).toBe(to);
  });
});

it('knows a place that is said to lead to several rooms', () => {
  const several = (name: string, here = ['2A', 'hall', 'hall and yard']) => readName(name, here).several;
  for (const name of ['2A Stairs to 2C and 2D', 'to 7, 8 & 9 (below)', 'to rooms 7 / 8', 'to hall or 2C']) expect(several(name)).toBe(true);
  for (const name of ['to 2C', 'to hall and yard', 'to 2C and beyond', 'to be and not', '2A']) expect(several(name)).toBeUndefined();
});

it('keeps squares as runs', () => {
  expect(runsFrom([7, 3, 4, 5, 7, 9])).toEqual([3, 3, 7, 1, 9, 1]);
  expect(runsFrom([])).toEqual([]);
});

describe('where the party arrives', () => {
  const wall = (x1: number, y1: number, x2: number, y2: number, door: RoomWall['door'] = 0, ds: RoomWall['ds'] = 0): RoomWall => ({ c: [x1 * 100, y1 * 100, x2 * 100, y2 * 100], move: 20, door, ds });
  const label = (text: string, x: number, y: number) => ({ text, x: x * 100, y: y * 100 });
  /** Two rooms of 4 by 4 side by side, the first with a door at its foot and the second with a secret one, and a passage beside them that nobody labelled. Nothing else has walls. */
  const WALLS = [
    wall(1, 1, 11, 1), wall(1, 1, 1, 5), wall(5, 1, 5, 5), wall(9, 1, 9, 5), wall(11, 1, 11, 5),
    wall(1, 5, 3, 5), wall(3, 5, 4, 5, 1), wall(4, 5, 7, 5), wall(7, 5, 8, 5, 2), wall(8, 5, 11, 5),
  ];
  const read = (walls: RoomWall[], ...more: ReturnType<typeof label>[]) => roomsOf({ width: 1_300, height: 900, gridSize: 100, walls, labels: [label('1', 2.5, 2.5), label('2', 6.5, 2.5), ...more] });
  const MAP = read(WALLS);
  const at = (col: number, row: number) => row * 13 + col;
  const region = (name: string, ...squares: number[]): DrawnPlace => ({ kind: 'region', name, squares: runsFrom(squares) });
  const start = (places: DrawnPlace[], { map, floor } = MAP) => startOf(map, places, floor);

  it('is the label, without a word, if there is one', () => {
    expect(start([region('start', at(5, 1))], read(WALLS, label('start', 2.5, 3.5)))).toEqual({ findings: [] });
    expect(start([])).toEqual({ findings: [] });
  });

  it.each<[string, string[], string | undefined]>([
    ['the region start', ['Side entrance', 'Main entrance', 'Start'], 'Start'], ['the main entrance', ['Side entrance', '1 Main Entrance'], '1 Main Entrance'], ['the only entrance', ['Tables', 'Entrance to 7'], 'Entrance to 7'],
    ['none, if none has that word', ['Entranceway', 'Tables'], undefined],
  ])('is %s', (_what, names, region_) => {
    const { start: square, findings } = start(names.map((name) => region(name, name === region_ ? at(2, 1) : at(6, 2))));
    expect([square, findings]).toEqual(region_ === undefined ? [undefined, []] : [{ col: 2, row: 1 }, [{ kind: 'begins', region: region_ }]]);
  });

  it('is none of several that could be it, and that is said', () => {
    expect(start([region('Side entrance', at(1, 1)), region('Back entrance', at(5, 1))])).toEqual({ findings: [{ kind: 'begins' }] });
    expect(start([region('Main entrance', at(1, 1)), region('Main entrance', at(5, 1))])).toEqual({ findings: [{ kind: 'begins' }] });
    // A note is no place to arrive at.
    expect(start([{ ...region('Main entrance', at(1, 1)), kind: 'note' }])).toEqual({ findings: [] });
  });

  const ENTRANCE = { kind: 'begins', region: 'Entrance' };
  it.each<[string, number[], [number, number]]>([
    ['in the middle of the region', [at(1, 1), at(1, 2), at(1, 3)], [1, 2]],
    ['in the room, for a region that goes out over its door', [at(3, 4), at(3, 5)], [3, 4]],
    ['in the room of which it has most', [at(3, 2), at(4, 2), at(5, 2)], [4, 2]],
    ['in a passage without a label, and not in the room behind its wall', [at(9, 2), at(10, 2)], [9, 2]],
  ])('is %s', (_what, squares, [col, row]) => {
    expect(start([region('Entrance', ...squares)])).toEqual({ start: { col, row }, findings: [ENTRANCE] });
  });

  it('is behind the door that the region touches, if it lies outside, and that is said', () => {
    for (const square of [at(3, 5), at(3, 6), at(2, 5)]) expect(start([region('Entrance', square)])).toEqual({ start: { col: 3, row: 4 }, findings: [{ ...ENTRANCE, put: 'beside' }] });
  });

  it('is in the region before the house, if there is room for a party and a door is a short walk away', () => {
    const before = (col: number, row: number) => region('Entrance', at(col, row), at(col + 1, row), at(col, row + 1), at(col + 1, row + 1));
    expect(start([before(2, 7)])).toEqual({ start: { col: 2, row: 7 }, findings: [ENTRANCE] });
    // Too far from the door, or only near one that nobody is to know of.
    for (const [col, row] of [[11, 7], [11, 0]] as const) expect(start([before(col, row)])).toEqual({ findings: [{ ...ENTRANCE, put: 'nowhere' }] });
    const secret = WALLS.map((one) => (one.door === 1 ? { ...one, door: 0 as const } : one));
    expect(start([before(7, 6)], read(secret))).toEqual({ findings: [{ ...ENTRANCE, put: 'nowhere' }] });
  });

  it('is never behind a wall or a secret door, and that there is none is said', () => {
    for (const square of [at(7, 5), at(0, 2), at(6, 8)]) expect(start([region('Entrance', square)])).toEqual({ findings: [{ ...ENTRANCE, put: 'nowhere' }] });
  });

  it('is in a yard that has a label, though it reaches the edge of the map', () => {
    const yard = read(WALLS, label('-', 6.5, 7.5));
    expect(start([region('Entrance', at(2, 6), at(3, 6), at(4, 6))], yard)).toEqual({ start: { col: 3, row: 6 }, findings: [ENTRANCE] });
  });

  it('is rather in a place that is joined to others than in a pillar', () => {
    const pillar = [wall(2, 2, 4, 2), wall(4, 2, 4, 3), wall(2, 3, 4, 3), wall(2, 2, 2, 3)];
    const { map, floor } = roomsOf({ width: 1_300, height: 900, gridSize: 100, walls: [...WALLS, ...pillar], labels: [label('1', 1.5, 1.5)] });
    expect(startOf(map, [region('Entrance', at(2, 2), at(3, 2), at(2, 3))], floor).start).toEqual({ col: 2, row: 3 });
  });

  it('is in the region if the map has no labels', () => {
    const { map, floor } = roomsOf({ width: 1_300, height: 900, gridSize: 100, walls: [], labels: [] });
    expect(startOf(map, [region('Entrance', at(0, 0))], floor).start).toEqual({ col: 0, row: 0 });
  });
});
