import { withoutGaps } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import type { FloorPlan } from './floor-plan';
import { ROOM_MAP, testFloorPlan, testRooms } from './test-map';
import { type Built, type Line, type Point, buildWalls, carried, snapped } from './walls';

type Box = [number, number, number, number];
/** Two rooms side by side with a square of rock between them, and one under the first. */
const [A, B, C]: [Box, Box, Box] = [[2, 2, 8, 8], [9, 2, 15, 8], [2, 9, 8, 13]];
const GAP: Box = [7.9, 4.5, 9.1, 5.5];
const DOOR: Box = [8.5, 4.5, 8.5, 5.5];

const build = (plan: FloorPlan, drawn: Parameters<typeof testRooms>[0] = {}) => {
  const built = buildWalls(testRooms(drawn), plan, ROOM_MAP.size);
  if ('problem' in built) throw new Error(built.problem);
  return built;
};
/** A light map on which these rooms are drawn with lines. */
const lined = (rooms: { box?: Box; corners?: [number, number][] }[]): Parameters<typeof testRooms>[0] => ({
  rock: '#d8ceb4',
  doors: rooms.flatMap(({ box: [left, top, right, bottom] = [0, 0, 0, 0], corners = [[left, top], [right, top], [right, bottom], [left, bottom]] }) => corners.map((corner, i): Box => [...corner, ...corners[(i + 1) % corners.length]!])),
});
const problem = (plan: FloorPlan, drawn: Parameters<typeof testRooms>[0] = {}) => (buildWalls(testRooms(drawn), plan, ROOM_MAP.size) as { problem?: string }).problem;

/** Whether one gets from one place to the other without crossing any of these lines, a tenth of a square at a time. */
function reaches(lines: Line[], from: [number, number], to: [number, number]): boolean {
  const STEP = 0.1;
  const side = (ax: number, ay: number, bx: number, by: number, x: number, y: number) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  const crosses = (x1: number, y1: number, x2: number, y2: number) => lines.some(([a, b, c, d]) =>
    side(a, b, c, d, x1, y1) * side(a, b, c, d, x2, y2) <= 0 && side(x1, y1, x2, y2, a, b) * side(x1, y1, x2, y2, c, d) <= 0);
  const key = (x: number, y: number) => y * 1_000 + x;
  const at = ([x, y]: [number, number]) => [Math.round(x / STEP), Math.round(y / STEP)] as [number, number];
  // A little off the lines, which are at even places.
  const real = (n: number) => n * STEP + 0.0137;
  const [start, end] = [at(from), at(to)];
  const seen = new Set([key(...start)]);
  const open = [start];
  for (let next = open.pop(); next; next = open.pop()) {
    if (key(...next) === key(...end)) return true;
    const [x, y] = next;
    for (const [i, j] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as [number, number][]) {
      if (i < 0 || j < 0 || i > ROOM_MAP.columns / STEP || j > ROOM_MAP.rows / STEP || seen.has(key(i, j)) || crosses(real(x), real(y), real(i), real(j))) continue;
      seen.add(key(i, j));
      open.push([i, j]);
    }
  }
  return false;
}
const shut = ({ lines, doors }: Built): Line[] => [...lines, ...doors.map(({ c }) => c)];
const lengthOf = ([a, b, c, d]: Line) => Math.hypot(c - a, d - b);
/** Each side of the box has a line on it that is nearly as long. */
const isWalled = (lines: Line[], [left, top, right, bottom]: Box, by = 0.12) =>
  ([[left, top, right, top], [right, top, right, bottom], [left, bottom, right, bottom], [left, top, left, bottom]] as Line[]).every(([a, b, c, d]) =>
    lines.filter((line) => a === c ? Math.abs(line[0] - a) < by && Math.abs(line[2] - a) < by : Math.abs(line[1] - b) < by && Math.abs(line[3] - b) < by).reduce((sum, line) => sum + lengthOf(line), 0) > lengthOf([a, b, c, d]) - 1.5);

describe('the walls of a map', () => {
  it('go around its rooms, with a door in the gap between two', () => {
    const built = build(testFloorPlan([{ box: A }, { box: B }], [{ c: DOOR }]), { rooms: [A, B, GAP], doors: [DOOR] });
    expect(isWalled(built.lines, A) && isWalled(built.lines, B)).toBe(true);
    expect(built.doors).toHaveLength(1);
    expect(reaches(built.lines, [4, 4], [12, 4])).toBe(true);
    expect(reaches(shut(built), [4, 4], [12, 4])).toBe(false);
    expect(reaches(built.lines, [4, 4], [18, 12])).toBe(false);
  });

  it.each([-0.35, 0.35])('are moved to where the light floor ends, from %d squares off', (off) => {
    const [left, top, right, bottom] = A;
    const { lines } = build(testFloorPlan([{ box: [left + off, top + off, right + off, bottom + off] }]), { rooms: [A] });
    expect(lines).toHaveLength(4);
    expect(isWalled(lines, A, 0.1)).toBe(true);
  });

  it('stay as they were given where no edge can be seen', () => {
    const box: Box = [3, 10, 6, 13];
    // Most of the others can, as else none of it would be believed.
    expect(isWalled(build(testFloorPlan([{ box: A }, { box: B }, { box }]), { rooms: [A, B] }).lines, box, 0.1)).toBe(true);
  });

  it('leave rooms that touch open to each other, but not those that only meet at a corner', () => {
    const [hall, way, other]: [Box, Box, Box] = [[2, 2, 8, 8], [8, 4, 12, 6], [12, 6, 16, 10]];
    const drawn = { rooms: [hall, way, other] };
    const joined = build(testFloorPlan([{ box: hall }, { box: way }]), drawn);
    expect(reaches(joined.lines, [4, 4], [11, 5])).toBe(true);
    expect(isWalled(joined.lines, hall)).toBe(false);
    const corner = build(testFloorPlan([{ box: way }, { box: other, plan: 2 }]), drawn);
    expect(reaches(corner.lines, [9, 5], [14, 8])).toBe(false);
  });

  it('leave them open also when the touching sides were moved apart', () => {
    const [hall, way]: [Box, Box] = [[2, 2, 8, 8], [8, 4, 12, 6]];
    // Something dark stands where they meet.
    const { lines } = build(testFloorPlan([{ box: hall }, { box: way }]), { rooms: [[2, 2, 7.8, 8], [8.2, 4, 12, 6]] });
    expect(reaches(lines, [4, 4], [11, 5])).toBe(true);
  });

  it('stand between rooms that touch where a door is between them, as in a house with thin walls', () => {
    const [left, right]: [Box, Box] = [[2, 2, 8, 8], [8, 2, 14, 8]];
    const built = build(testFloorPlan([{ box: left }, { box: right }], [{ c: [8, 4.5, 8, 5.5] }]), { rooms: [[2, 2, 14, 8]], doors: [[8, 2, 8, 8]] });
    expect(reaches(built.lines, [4, 4], [12, 4])).toBe(true);
    expect(reaches(shut(built), [4, 4], [12, 4])).toBe(false);
  });

  it('stand between a house and the open ground around it', () => {
    const house: Box = [6, 4, 12, 10];
    const built = build(testFloorPlan([{ box: [0, 0, 20, 15], outdoors: true }, { box: house }], [{ c: [8.5, 10.2, 9.5, 10.2] }]), { rock: '#7a8a5a', rooms: [house] });
    expect(isWalled(built.lines, house, 0.25)).toBe(true);
    expect(reaches(built.lines, [8, 8], [2, 2])).toBe(true);
    expect(reaches(shut(built), [8, 8], [2, 2])).toBe(false);
  });
});

describe('a side that is moved to the drawn edge', () => {
  // In cells, of which 12 are a square.
  const LIGHT = 220;
  const DARK = 40;

  it('has no corner far from where it was, though it meets the next at a shallow angle', () => {
    const top: Point[] = [[24, 60], [96, 36], [168, 60], [240, 36]];
    const outline: Point[] = [...top, [240, 160], [24, 160]];
    // The roof is drawn higher and lower than it was given, in turn.
    const roof = (x: number) => {
      const i = Math.min(2, Math.max(0, Math.floor((x - 24) / 72)));
      const [from, to] = [top[i]!, top[i + 1]!];
      return from[1] + ((to[1] - from[1]) * (x - from[0])) / 72 + (i % 2 ? 5 : -5);
    };
    const moved = snapped(outline, [], (x, y) => (y > roof(x) ? LIGHT : DARK));
    const far = moved.map(([x, y], i) => Math.hypot(x - outline[i]![0], y - outline[i]![1]));
    expect(Math.max(...far.slice(1, 3))).toBeGreaterThan(0);
    expect(Math.max(...far)).toBeLessThanOrEqual(9);
  });

  it('meets the next at a right angle where both edges are, however far both were moved', () => {
    const moved = snapped([[24, 24], [96, 24], [96, 96], [24, 96]], [], (x, y) => (x > 17 && x < 103 && y > 17 && y < 103 ? LIGHT : DARK));
    [[17, 17], [103, 17], [103, 103], [17, 103]].forEach(([x, y], i) => {
      expect(moved[i]![0]).toBeCloseTo(x!, 0);
      expect(moved[i]![1]).toBeCloseTo(y!, 0);
    });
  });

  it('stays, with all of its room, if the outline would cross itself', () => {
    // Two halves with a thin wall between them, each of whose sides sees a clear edge only beyond the other.
    const outline: Point[] = [[12, 12], [108, 12], [108, 96], [62, 96], [62, 48], [58, 48], [58, 96], [12, 96]];
    const strip = (x: number) => (x > 36 && x <= 56 ? LIGHT - 9 * (x - 36) : x >= 64 && x < 84 ? LIGHT - 9 * (84 - x) : LIGHT);
    expect(snapped(outline, [], strip)).toEqual(outline);
  });
});

describe('a door', () => {
  const drawn = { rooms: [A, B, GAP], doors: [DOOR] };
  const plan = (c: Box, kind: 'door' | 'locked' | 'secret' = 'door') => testFloorPlan([{ box: A }, { box: B }], [{ c, kind }]);

  it.each<[string, Box]>([
    ['in the wall', DOOR],
    ['a little inside one room', [7.7, 4.5, 7.7, 5.5]],
    ['a little inside the other', [9.3, 4.5, 9.3, 5.5]],
    ['askew', [8.35, 4.5, 8.65, 5.5]],
    ['too short', [8.5, 4.7, 8.5, 5.3]],
  ])('that is given %s ends where walls end, and nothing stands in it', (_case, given) => {
    const built = build(plan(given), drawn);
    const [{ c }] = built.doors as [Built['doors'][number]];
    for (const end of [c.slice(0, 2), c.slice(2)]) expect(built.lines.some((line) => String(line.slice(0, 2)) === String(end) || String(line.slice(2)) === String(end))).toBe(true);
    expect(c[0]).toBeGreaterThan(8);
    expect(c[0]).toBeLessThan(9);
    expect(lengthOf(c)).toBeGreaterThan(0.5);
    expect(lengthOf(c)).toBeLessThan(1.3);
    // The middle nine tenths of it.
    const inner = c.map((value, i) => value + 0.05 * (c[(i + 2) % 4]! - value)) as Line;
    const cross = ([a, b, x, y]: Line, [i, j, k, l]: Line) => {
      const side = (p: number, q: number, r: number, s: number, u: number, v: number) => (r - p) * (v - q) - (s - q) * (u - p);
      return side(a, b, x, y, i, j) * side(a, b, x, y, k, l) < 0 && side(i, j, k, l, a, b) * side(i, j, k, l, x, y) < 0;
    };
    expect(built.lines.filter((line) => cross(line, inner))).toEqual([]);
    expect(reaches(built.lines, [4, 4], [12, 4])).toBe(true);
    expect(reaches(shut(built), [4, 4], [12, 4])).toBe(false);
  });

  it('that is given twice is one, and secret if either is', () => {
    const twice = testFloorPlan([{ box: A }, { box: B }], [{ c: DOOR }, { c: [8.55, 4.5, 8.55, 5.5], kind: 'secret' }]);
    const built = build(twice, drawn);
    expect(built.doors).toEqual([]);
    expect(built.secrets).toHaveLength(1);
  });

  it('that leads nowhere is left out, and more than a quarter of them fail the map', () => {
    const rooms = [{ box: A }, { box: B }, { box: C }];
    const good = [{ c: DOOR }, { c: [4, 8.5, 5, 8.5] as Box }, { c: [6, 8.5, 7, 8.5] as Box }];
    const lost = { c: [0.8, 4, 0.8, 5] as Box };
    const { doors, lines } = build(testFloorPlan(rooms, [...good, lost]), { rooms: [A, B, C, GAP] });
    expect(doors).toHaveLength(3);
    // No niche is left where it was.
    expect(isWalled(lines, A)).toBe(true);
    expect(problem(testFloorPlan(rooms, [...good, lost, { c: [17, 4, 17, 5] }]), { rooms: [A, B, C, GAP] })).toBe('doors');
    // One of no length is none.
    expect(problem(testFloorPlan(rooms, [...good, lost, { c: [8, 4, 8, 4] }]), { rooms: [A, B, C, GAP] })).toBe('doors');
  });
});

describe('a door that leads out of the drawing', () => {
  const [rooms, drawn] = [[{ box: A }, { box: B }], { rooms: [A, B, GAP] }];
  const inner = { c: DOOR };
  /** In the outer walls: on the line, a little outside and inside, at the top, and a little askew. */
  const out: Box[] = [[2, 3, 2, 4], [1.7, 6, 1.7, 7], [14.8, 4, 14.8, 5], [4, 2, 5, 2], [11, 8, 12, 8.2]];

  it.each(['door', 'locked', 'secret'] as const)('is solid wall and no fault of the map: %s', (kind) => {
    const without = build(testFloorPlan(rooms, [inner]), drawn);
    const built = build(testFloorPlan(rooms, [inner, ...out.map((c) => ({ c, kind }))]), drawn);
    expect(built).toEqual({ ...without, hides: kind === 'secret' });
  });

  it.each<[string, Box, 'door' | 'secret']>([
    ['is far from any room', [0.8, 4, 0.8, 5], 'door'],
    ['goes across the wall', [1.5, 5, 2.5, 5], 'secret'],
    ['stands in the middle of a room', [5, 4, 5, 5], 'secret'],
  ])('is a fault still if it %s', (_case, c, kind) => {
    expect(problem(testFloorPlan(rooms, [inner, { c, kind }]), drawn)).toBe('doors');
  });
});

/** The walls once these secret doors were found, without the doors themselves. */
const found = (built: Built, which: number[], of: 'secrets' | 'ways' = 'secrets'): Line[] => which.reduce<Line[]>((all, i) => {
  const { open, add } = built[of][i]!;
  return [...all.flatMap((line) => withoutGaps(line, open, 0.04) ?? [line]), ...add];
}, built.lines);

describe('a secret door', () => {
  const drawn = { rooms: [A, B, C] };
  const rooms = [{ box: A }, { box: B }, { box: C }];
  const door = { c: DOOR };
  const [first, second]: [Box, Box] = [[3, 8.5, 4, 8.5], [6, 8.5, 7, 8.5]];
  const secret = (c: Box) => ({ c, kind: 'secret' as const });
  const walls = ({ lines, doors }: Built) => ({ lines, doors });

  it('leaves the walls exactly as they are without it, until it is found', () => {
    const without = build(testFloorPlan(rooms.slice(0, 2), [door]), drawn);
    const built = build(testFloorPlan(rooms, [door, secret(first), secret(second)]), drawn);
    // Those of the third room stand apart from the others, so they are all that is more.
    const third = build(testFloorPlan(rooms.slice(2)), drawn);
    const sorted = (lines: Line[]) => lines.map(String).sort();
    expect(sorted(built.lines)).toEqual(sorted([...without.lines, ...third.lines]));
    expect(built.doors).toEqual(without.doors);
    expect(built.secrets).toHaveLength(2);
  });

  it.each([[[0, 1]], [[1, 0]]])('opens a way when it is found, as an ordinary door does, in the order %o', (order) => {
    const built = build(testFloorPlan(rooms, [door, secret(first), secret(second)]), drawn);
    const [one, other] = order as [number, number];
    expect(reaches(built.lines, [4, 4], [4, 11])).toBe(false);
    const now = found(built, [one]);
    expect(reaches(now, [4, 4], [4, 11])).toBe(true);
    expect(reaches([...now, built.secrets[one]!.door], [4, 4], [4, 11])).toBe(false);
    // Nor does one get into the rock.
    expect(reaches(now, [4, 4], [18, 12])).toBe(false);
    const both = found(built, order);
    expect(reaches([...both, built.secrets[one]!.door], [4, 4], [4, 11])).toBe(true);
    expect(reaches([...both, built.secrets[one]!.door, built.secrets[other]!.door], [4, 4], [4, 11])).toBe(false);
    const ordinary = build(testFloorPlan(rooms, [door, { c: first }, { c: second }]), drawn);
    for (const [i, { door: at }] of built.secrets.entries()) {
      const there = ordinary.doors.map(({ c }) => c).filter((c) => Math.hypot(c[0] - at[0], c[1] - at[1]) < 0.15 && Math.hypot(c[2] - at[2], c[3] - at[3]) < 0.15);
      expect(there, `door ${i}`).toHaveLength(1);
    }
  });

  it('stands in a slanted wall as well', () => {
    // Two rooms with a wall of 45 degrees between them, where nothing drawn moves the sides.
    const slanted = [{ corners: [[2, 2], [10, 2], [2, 10]] as [number, number][] }, { corners: [[11, 3], [11, 11], [3, 11]] as [number, number][] }];
    const at: Box = [6.15, 6.85, 6.85, 6.15];
    const without = build(testFloorPlan(slanted.slice(0, 1)), lined(slanted));
    const built = build(testFloorPlan(slanted, [secret(at)]), lined(slanted));
    for (const line of without.lines) expect(built.lines).toContainEqual(line);
    expect(built.secrets).toHaveLength(1);
    expect(reaches(built.lines, [4, 4], [9, 9])).toBe(false);
    const now = found(built, [0]);
    expect(reaches(now, [4, 4], [9, 9])).toBe(true);
    expect(reaches([...now, built.secrets[0]!.door], [4, 4], [9, 9])).toBe(false);
    expect(reaches(now, [4, 4], [18, 12])).toBe(false);
  });

  it.each<[string, Box]>([['touch', [8, 2, 14, 8]], ['have a thin wall between them', [8.15, 2, 14, 8]]])('has an unbroken wall where rooms %s', (_case, right) => {
    const plan = (c: Box) => testFloorPlan([{ box: [2, 2, 8, 8] }, { box: right }], [secret(c)]);
    const pictured = { rooms: [[2, 2, 14, 8] as Box] };
    const [high, low] = [build(plan([8.05, 3, 8.05, 4]), pictured), build(plan([8.05, 6, 8.05, 7]), pictured)];
    // Nothing tells where in the wall it is.
    expect(walls(high)).toEqual(walls(low));
    for (const [built, lengths] of [[high, 1], [low, 1]] as const) {
      expect(built.secrets).toHaveLength(1);
      expect(lengthOf(built.secrets[0]!.door)).toBeCloseTo(lengths, 0);
      expect(reaches(built.lines, [4, 4], [12, 4])).toBe(false);
      expect(reaches(found(built, [0]), [4, 4], [12, 4])).toBe(true);
      expect(reaches([...found(built, [0]), built.secrets[0]!.door], [4, 4], [12, 4])).toBe(false);
    }
  });

  it('at the end of a narrow way opens no more than the way', () => {
    const [room, way]: [Box, Box] = [[2, 2, 8, 8], [9, 4.5, 14, 5.5]];
    const built = build(testFloorPlan([{ box: room }, { box: way }], [secret([8.5, 4.3, 8.5, 5.9])]), { rooms: [room, way] });
    const now = found(built, [0]);
    expect(reaches(now, [4, 4], [12, 5])).toBe(true);
    expect(reaches(now, [4, 4], [18, 12])).toBe(false);
    expect(reaches([...now, built.secrets[0]!.door], [4, 4], [12, 5])).toBe(false);
  });

  it('does not keep the short end of a way from being moved to the drawn edge', () => {
    const [way, given]: [Box, Box] = [[9, 4.4, 14, 5.6], [9.33, 4.4, 14, 5.6]];
    const pictured = { rooms: [A, way] };
    const sorted = (lines: Line[]) => lines.map(String).sort();
    const without = [A, given].flatMap((box) => build(testFloorPlan([{ box }]), pictured).lines);
    const built = build(testFloorPlan([{ box: A }, { box: given }], [secret([8.7, 4.4, 8.7, 5.6])]), pictured);
    expect(sorted(built.lines)).toEqual(sorted(without));
    expect(isWalled(built.lines, way)).toBe(true);
    // What is cut out lies on the moved wall.
    expect(built.secrets).toHaveLength(1);
    expect(built.secrets[0]!.open.map(([x]) => x).sort((a, b) => a - b)).toEqual([expect.closeTo(8, 1), expect.closeTo(9, 1)]);
    expect(reaches(found(built, [0]), [4, 4], [12, 5])).toBe(true);
    expect(reaches([...found(built, [0]), built.secrets[0]!.door], [4, 4], [12, 5])).toBe(false);
  });

  it('is left out where no clean way can be made, and counts as a door that leads nowhere', () => {
    const plan = (c: Box) => testFloorPlan(rooms.slice(0, 2), [door, secret(c)]);
    // One into the rock, and one where an ordinary door is.
    for (const c of [[0.8, 4, 0.8, 5], [8.5, 4.9, 8.5, 5.9]] as Box[]) expect(problem(plan(c), drawn)).toBe('doors');
    const more = testFloorPlan(rooms, [door, { c: first }, { c: second }, secret([0.8, 4, 0.8, 5])]);
    const built = build(more, drawn);
    expect(built.secrets).toEqual([]);
    expect(isWalled(built.lines, A)).toBe(true);
  });
});

describe('a way that nothing on the map shows', () => {
  const plan = (...boxes: Box[]) => testFloorPlan(boxes.map((box) => ({ box })));

  it('is known between rooms that are closed off from each other, and is in no way in the walls', () => {
    const built = build(plan(A, B, C), { rooms: [A, B, C] });
    const alone = [A, B, C].flatMap((box) => build(plan(box), { rooms: [A, B, C] }).lines);
    expect(built.lines.map(String).sort()).toEqual(alone.map(String).sort());
    expect([built.doors, built.secrets]).toEqual([[], []]);
    // From the first room to each of the others, but not twice.
    expect(built.ways.map(({ rooms }) => [...rooms].sort())).toEqual(expect.arrayContaining([[0, 1], [0, 2]]));
    expect(built.ways).toHaveLength(2);
    const to = built.ways.findIndex(({ rooms }) => rooms.includes(1));
    expect(lengthOf(built.ways[to]!.door)).toBeCloseTo(1, 1);
    expect(reaches(built.lines, [4, 4], [12, 4])).toBe(false);
    const now = found(built, [to], 'ways');
    expect(reaches(now, [4, 4], [12, 4])).toBe(true);
    expect(reaches(now, [4, 4], [4, 11])).toBe(false);
    expect(reaches(now, [4, 4], [18, 12])).toBe(false);
    expect(reaches([...now, built.ways[to]!.door], [4, 4], [12, 4])).toBe(false);
  });

  it('is not made where a door or a secret door leads', () => {
    for (const kind of ['door', 'secret'] as const) expect(build(testFloorPlan([{ box: A }, { box: B }], [{ c: DOOR, kind }]), { rooms: [A, B] }).ways).toEqual([]);
  });

  it('is as wide as the narrower room, and where that is', () => {
    const lane: Box = [9, 6, 14, 6.6];
    const built = build(plan(A, lane), { rooms: [A, lane] });
    expect(built.ways).toHaveLength(1);
    expect(lengthOf(built.ways[0]!.door)).toBeCloseTo(0.6, 1);
    expect(reaches(found(built, [0], 'ways'), [4, 4], [12, 6.3])).toBe(true);
    // Two that only meet with a corner of their sides have none.
    expect(build(plan([2, 2, 8, 8], [9, 7.7, 15, 12]), { rooms: [[2, 2, 8, 8], [9, 7.7, 15, 12]] }).ways).toEqual([]);
  });

  it.each<[string, Box, number]>([['two squares', [10, 2, 15, 8], 1], ['more', [10.5, 2, 15, 8], 0]])('goes over %s at the most', (_case, box, ways) => {
    expect(build(plan(A, box), { rooms: [A, box] }).ways).toHaveLength(ways);
  });

  it('goes neither to another plan nor through a room of one', () => {
    const [left, middle, right]: [Box, Box, Box] = [[2, 2, 6, 8], [6.4, 1, 7.4, 9], [7.8, 2, 12, 8]];
    const rooms = [{ box: left }, { box: middle, plan: 2 }, { box: right }];
    expect(build(testFloorPlan(rooms), { rooms: [left, middle, right] }).ways).toEqual([]);
    // Of the same plan it may be on the way.
    expect(build(plan(left, middle, right), { rooms: [left, middle, right] }).ways.map(({ rooms: ends }) => [...ends].sort())).toEqual(expect.arrayContaining([[0, 1], [1, 2]]));
  });

  it('may lead out of a house whose door is not on the map', () => {
    const [ground, house]: [Box, Box] = [[0, 0, 20, 15], [6, 4, 12, 10]];
    const built = build(testFloorPlan([{ box: ground, outdoors: true }, { box: house }]), { rock: '#7a8a5a', rooms: [house] });
    expect(built.ways).toHaveLength(1);
    expect(reaches(built.lines, [8, 8], [2, 2])).toBe(false);
    expect(reaches(found(built, [0], 'ways'), [8, 8], [2, 2])).toBe(true);
  });
});

describe('the check of the walls', () => {
  /** That many rooms of two squares, three squares from each other and all in one plan. */
  const apart = (n: number) => Array.from({ length: n }, (_, i) => ({ box: [1 + 5 * (i % 4), 1 + 5 * Math.floor(i / 4), 3 + 5 * (i % 4), 3 + 5 * Math.floor(i / 4)] as Box }));
  const of = (...rooms: Parameters<typeof testFloorPlan>[0]) => problem(testFloorPlan(rooms), lined(rooms));

  describe('of whether the outlines are where the rooms are drawn', () => {
    const boxes: Box[] = [[2, 2, 7, 6], [8, 2, 11, 6], [12.5, 1, 18, 5], [2, 7.5, 6, 13], [7.5, 7.5, 12, 11], [13.5, 7.5, 21, 13]];
    const scaled = (by: number): Box[] => boxes.map(([left, top, right, bottom]) => {
      const [x, y] = [(left + right) / 2, (top + bottom) / 2];
      return [x + (left - x) * by, y + (top - y) * by, x + (right - x) * by, y + (bottom - y) * by];
    });
    const moved = boxes.map(([left, top, right, bottom]): Box => [left + 1.4, top + 1.2, right + 1.4, bottom + 1.2]);
    const elsewhere: Box[] = [[0.9, 6.4, 5.2, 11.3], [5.6, 4.2, 9.3, 9.6], [10.2, 6.3, 15.4, 10.2], [15.9, 2.7, 22.3, 6.6]];
    const judge = (given: Box[], more: object = {}) => problem(testFloorPlan(given.map((box) => ({ box }))), { rooms: boxes, ...more });

    it.each<[string, object]>([['light on dark', {}], ['dark on light', { rock: '#d8ceb4', ground: '#5a5248' }], ['in lines', lined(boxes.map((box) => ({ box })))]])('passes those that are, %s', (_case, drawn) => {
      expect(judge(boxes, drawn)).toBeUndefined();
      expect(judge(moved, drawn)).toBe('misplaced');
    });

    it.each<[string, Box[]]>([['moved', moved], ['shrunk', scaled(0.6)], ['made up', elsewhere]])('fails those that are %s', (_case, given) => {
      expect(judge(given)).toBe('misplaced');
    });

    it('says nothing of ground out of doors, short sides or the edge of the picture', () => {
      const [ground, scrap]: [Box, Box] = [[3, 3, 12, 12], [14, 4, 14.9, 4.9]];
      expect(problem(testFloorPlan([{ box: ground, outdoors: true }, { box: scrap }, { box: [0, 0, 24, 15] }]), { rock: '#d8ceb4' })).toBeUndefined();
    });
  });

  it('fails a map if more than half of its rooms are closed off each by itself', () => {
    expect(of(...apart(4))).toBe('cut off');
    // One that touches the last makes two of five that are not alone.
    expect(of(...apart(4), { box: [18, 1, 20, 3] })).toBe('cut off');
    expect(of(...apart(4), { box: [18, 1, 20, 3] }, { box: [18, 3, 20, 5] }, { box: [16, 3, 18, 5] })).toBeUndefined();
    // So few tell nothing.
    expect(of(...apart(3))).toBeUndefined();
  });

  it('lets parts be that lie too far from each other', () => {
    const row = (y: number, plan: number) => Array.from({ length: 6 }, (_, i) => ({ box: [2 + i, y, 3 + i, y + 2] as Box, plan }));
    expect(of(...row(2, 1), ...row(8, 1))).toBeUndefined();
    expect(of(...row(2, 1), ...row(8, 2))).toBeUndefined();
  });

  it('takes no notice of a scrap of ground', () => {
    const scrap = { box: [20, 13, 20.9, 13.9] as Box, outdoors: true, label: 'z' };
    const four = [...apart(4).slice(0, 1), { box: [3, 1, 5, 3] as Box }, ...apart(4).slice(2)];
    const built = build(testFloorPlan([...four, scrap, scrap]), lined(four));
    expect(built.rooms).toHaveLength(4);
    // It is one that others are part of.
    expect(build(testFloorPlan([{ box: [18, 11, 20, 13], outdoors: true }, { ...scrap, box: [18, 13, 18.9, 13.9] }]), { rock: '#d8ceb4' }).rooms).toHaveLength(2);
  });

  it('fails a map with no rooms', () => {
    expect(problem({ inside: true, rooms: [], doors: [] })).toBe('no rooms');
  });
});

describe('buildings that are seen from the roof', () => {
  const ground = { box: [0, 0, 24, 15] as Box, outdoors: true, label: 'g' };
  // Each is a plan of its own, as they stand apart from each other.
  const houses = ([[2, 2, 6, 5], [10, 2, 14, 6], [3, 9, 7, 13], [12, 9, 18, 13]] as Box[]).map((box, i) => ({ box, plan: i + 2, label: `${i + 1}` }));
  const drawn = { rock: '#7a8a5a', ground: '#4a2a1a', rooms: houses.map(({ box }) => box) };
  const middle = ([left, top, right, bottom]: Box): [number, number] => [(left + right) / 2, (top + bottom) / 2];
  const asSolid = (plan: FloorPlan) => buildWalls(testRooms(drawn), plan, ROOM_MAP.size, true);

  it('are solid blocks when a person says so, and nobody begins in one', () => {
    const built = asSolid(testFloorPlan([ground, ...houses])) as Built;
    for (const { box } of houses) {
      expect(isWalled(built.lines, box, 0.2)).toBe(true);
      expect(reaches(built.lines, [22, 7], middle(box))).toBe(false);
    }
    expect(built).toMatchObject({ doors: [], secrets: [], ways: [], hides: false, rooms: [{ label: 'g' }] });
    const over = carried(built, { across: 1, down: 1, left: 0, top: 0, columns: 24, rows: 15 });
    expect(over).toMatchObject({ solid: true, rooms: [{ label: 'g' }] });
    const { col, row } = over.start!;
    expect(houses.some(({ box: [left, top, right, bottom] }) => col >= left && col < right && row >= top && row < bottom)).toBe(false);
  });

  it('are one block where two parts of one touch', () => {
    const { lines } = buildWalls(testRooms({ ...drawn, rooms: [...drawn.rooms, [6, 3, 8, 5]] }), testFloorPlan([ground, ...houses, { box: [6, 3, 8, 5], plan: 2 }]), ROOM_MAP.size, true) as Built;
    expect(lines.some(([a, b, c, d]) => Math.abs(a - 6) < 0.2 && Math.abs(c - 6) < 0.2 && Math.min(b, d) > 2.8 && Math.max(b, d) < 5.2 && Math.abs(d - b) > 1.5)).toBe(false);
  });

  // It may be a dungeon of which doors or passages were missed.
  it.each<[string, Parameters<typeof testFloorPlan>]>([
    ['stand in open ground', [[ground, ...houses]]],
    ['stand in nothing that the answer has', [houses]],
  ])('are never taken for solid by code, also where they %s', (_case, plan) => {
    expect(buildWalls(testRooms(drawn), testFloorPlan(...plan), ROOM_MAP.size)).toEqual({ problem: 'cut off' });
  });

  it('are solid when a person says so, whatever else the answer has', () => {
    const built = asSolid(testFloorPlan(houses, [{ c: [3.5, 5, 4.5, 5] }])) as Built;
    for (const { box } of houses) expect(isWalled(built.lines, box, 0.2)).toBe(true);
    expect(built).toMatchObject({ doors: [], secrets: [], ways: [], rooms: [{ label: null, outdoors: true }] });
    expect(carried(built, { across: 1, down: 1, left: 0, top: 0, columns: 24, rows: 15 }).start).toBeDefined();
  });

  it('are never made where something is hidden, nor where they are not drawn', () => {
    expect(asSolid(testFloorPlan(houses, [{ c: [3.5, 5, 4.5, 5], kind: 'secret' }]))).toEqual({ problem: 'hidden' });
    expect(asSolid(testFloorPlan(houses.map((house) => ({ ...house, box: house.box.map((n) => n + 1.4) as Box }))))).toEqual({ problem: 'misplaced' });
    expect(asSolid(testFloorPlan([ground]))).toEqual({ problem: 'no rooms' });
    expect(asSolid({ inside: false, rooms: [], doors: [] })).toEqual({ problem: 'no inside' });
  });
});

describe('walls that are carried over to another version', () => {
  type Room = Built['rooms'][number];
  const room = (label: string | null, [left, top, right, bottom]: Box, more: Partial<Room> = {}): Room => ({ label, outdoors: false, part: 1, outline: [[left, top], [right, top], [right, bottom], [left, bottom]], ...more });
  const built: Built = {
    lines: [[2, 2, 8, 2], [0, 5, 20, 5]], doors: [{ c: [8, 4, 8, 5], kind: 'locked' }, { c: [0.1, 1, 0.1, 2], kind: 'door' }], hides: false,
    secrets: [
      { open: [[8, 4, 8, 5], [9, 4, 9, 5]], add: [[8, 4, 8.5, 4], [8.5, 4, 9, 4], [8, 5, 8.5, 5], [8.5, 5, 9, 5]], door: [8.5, 4, 8.5, 5] },
      { open: [[3, 0, 3, 1], [4, 0, 4, 1]], add: [], door: [3.5, 0, 3.5, 1] },
    ],
    ways: [],
    rooms: [room('4', [2, 2, 8, 8]), room(null, [10, 2, 18, 12]), { label: 'x', outdoors: false, part: 1, outline: [[0, 0], [0.2, 0], [0.2, 1]] }],
  };
  const ONTO = { across: 1, down: 1, left: 0, top: 0, columns: 20, rows: 15 };

  it('are in its squares, from its first line, and end at its edge', () => {
    // Its squares are of the same size, but a quarter of one was cut off at the left and half a one at the top.
    const over = carried(built, { across: 1, down: 1, left: 0.25, top: 0.5, columns: 19, rows: 14 });
    expect(over.lines).toEqual([[1.75, 1.5, 7.75, 1.5], [0, 4.5, 19, 4.5]]);
    expect(over.doors).toEqual([{ c: [7.75, 3.5, 7.75, 4.5], kind: 'locked' }]);
    // A secret door that is cut by the edge is none.
    expect(over.secrets).toEqual([{ open: [[7.75, 3.5, 7.75, 4.5], [8.75, 3.5, 8.75, 4.5]], add: [[7.75, 3.5, 8.25, 3.5], [8.25, 3.5, 8.75, 3.5], [7.75, 4.5, 8.25, 4.5], [8.25, 4.5, 8.75, 4.5]], door: [8.25, 3.5, 8.25, 4.5] }]);
  });

  it('are stretched to squares of another size', () => {
    expect(carried(built, { across: 2, down: 2, left: 0, top: 0, columns: 40, rows: 30 }).lines[0]).toEqual([4, 4, 16, 4]);
  });

  it('say in which square to stand in each room, and begin in the largest', () => {
    const over = carried(built, ONTO);
    expect(over.rooms).toEqual([{ label: '4', at: { col: 4, row: 4 } }, { label: 'x', at: { col: 0, row: 0 } }]);
    expect(over.start).toEqual({ col: 13, row: 5 });
  });

  it('begin out of doors if there is such a place, in the middle of a square that is in it', () => {
    const outdoors: Built = { ...built, rooms: [...built.rooms, room(null, [1.8, 9.2, 4.4, 11.4], { outdoors: true })] };
    expect(carried(outdoors, ONTO).start).toEqual({ col: 3, row: 10 });
  });

  it('begin out of doors, and not in the house that stands there', () => {
    const rooms = [room(null, [0, 0, 20, 15], { outdoors: true }), room('1', [5, 3, 15, 12])];
    const { col, row } = carried({ ...built, rooms }, ONTO).start!;
    expect(col >= 5 && col < 15 && row >= 3 && row < 12).toBe(false);
  });

  it('begin nowhere if a secret door hides any part, however large each is', () => {
    const start = (...rooms: Room[]) => carried({ ...built, hides: true, rooms }, ONTO).start;
    const [cell, hall, cave] = [room(null, [0, 0, 2, 2]), room(null, [2, 0, 6, 4]), room(null, [8, 2, 18, 12], { part: 2 })];
    const garden = room(null, [2, 11, 4, 13], { outdoors: true, part: 3 });
    for (const rooms of [[cell, hall, cave], [cell, cave], [cell, hall, garden], [cave, garden]]) expect(start(...rooms)).toBeUndefined();
    // Nothing can be told of one that could not be gone into.
    expect(start(hall, { ...cave, part: null })).toBeUndefined();
    // One that this version does not show tells of a hidden part all the same.
    expect(start(hall, room(null, [30, 2, 34, 6], { part: 2 }))).toBeUndefined();
    // Another way leads to all of it.
    expect(start(cell, hall)).toEqual({ col: 3, row: 1 });
    // Of two floors without secret doors either will do.
    expect(carried({ ...built, rooms: [hall, cave] }, ONTO).start).toEqual({ col: 12, row: 6 });
  });

  it('keep the ways that are in them, with the labels of the rooms that they join', () => {
    const way = { open: [[8, 6, 8, 7]] as Line[], add: [], door: [9, 6, 9, 7] as Line };
    const over = carried({ ...built, ways: [{ ...way, rooms: [0, 1] }, { ...way, door: [30, 6, 30, 7], rooms: [0, 2] }] }, ONTO);
    expect(over.ways).toEqual([{ ...way, between: ['4'] }]);
  });

  it('begin behind a way that the map does not show only if most rooms are there', () => {
    const way = (...rooms: [number, number]) => ({ open: [], add: [], door: [1, 1, 1, 2] as Line, rooms });
    const start = (ways: Built['ways'], ...rooms: Room[]) => carried({ ...built, ways, rooms }, ONTO).start;
    const [cell, hall, cave] = [room(null, [0, 0, 2, 2]), room(null, [2, 0, 6, 4]), room(null, [8, 2, 18, 12], { part: 2 })];
    const garden = room(null, [2, 11, 4, 13], { outdoors: true, part: 3 });
    expect(start([way(1, 2)], cell, hall, cave)).toEqual({ col: 3, row: 1 });
    expect(start([way(1, 2)], cell, hall, garden)).toEqual({ col: 3, row: 1 });
    // No way leads there, so it is a place of its own.
    expect(start([way(1, 2)], cell, hall, cave, garden)).toEqual({ col: 2, row: 11 });
    // Neither has more.
    expect(start([way(0, 1)], hall, cave)).toBeUndefined();
  });

  it('know which rooms only a secret door leads to', () => {
    const rooms = [{ box: A }, { box: B }, { box: C }];
    const { hides, rooms: parts } = build(testFloorPlan(rooms, [{ c: DOOR, kind: 'locked' }, { c: [4, 8.5, 5, 8.5], kind: 'secret' }]), { rooms: [A, B, C] });
    expect(hides).toBe(true);
    expect(parts[0]!.part).toBe(parts[1]!.part);
    expect(parts[2]!.part).not.toBe(parts[0]!.part);
    expect(build(testFloorPlan(rooms.slice(0, 2), [{ c: DOOR }]), { rooms: [A, B] }).hides).toBe(false);
  });
});
