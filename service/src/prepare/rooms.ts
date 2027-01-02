// Which squares of a prepared map are which room, and the ways between the rooms. Only the DM may know of it: it stays in the service.
import type { Square } from '@dungeon/shared';
import type { Finding } from './findings';
import { ASIDE, crosses, distanceTo, walkable } from './walkable';

/** A wall as Foundry has it, in pixels from the corner of the picture. */
export interface RoomWall {
  c: readonly [number, number, number, number];
  /** 0 for what can be walked through. */
  move: number;
  /** 1 a door, 2 a secret one. */
  door: 0 | 1 | 2;
  /** 1 open, 2 locked. */
  ds: 0 | 1 | 2;
}

/** The middle of its words, in pixels from the corner of the picture. */
export interface DrawnLabel {
  text: string;
  x: number;
  y: number;
}

export interface Room {
  /** As the user wrote it, without a full stop behind it. */
  label: string;
  /** The square of its label, the first of them by row and then by column if it is in several places. */
  middle: Square;
  /** Runs of squares, counted by row and then by column: the first of a run, how many, the first of the next, and so on. See `squaresOf`. */
  squares: number[];
}

export interface Way {
  /** The labels of the rooms on both sides, null for what is no room. */
  between: [string, string | null] | [null, null];
  /** `open`: with nothing between them. */
  by: 'door' | 'locked' | 'secret' | 'open';
  /** On the side of the first of them. */
  at: Square;
  /** One number for each null: every corridor, yard and space without a label has its own, so that those with the same number are reached through one another. */
  passages?: number[];
}

/** On what one can stand. Only to find out where the party arrives: it is not stored. */
export interface Floor {
  /** Of each square, counted by row and then by column: `outside` reaches the edge of the map and has no label, `shut` has neither a label nor a door, as a pillar. */
  kinds: ('joined' | 'shut' | 'outside')[];
  /** By a number for each room, yard and passage. */
  areas: ArrayLike<number>;
  /** The squares on both sides of each door but the secret ones. */
  doors: [number, number][];
  /** Those that one can walk to in one step. */
  next: (at: number) => number[];
}

/** As it is stored. */
export interface RoomsOfMap {
  columns: number;
  rows: number;
  rooms: Room[];
  ways: Way[];
  /** Where the party arrives. */
  start?: Square;
}

const NO_ROOM = '-';
const START = 'start';
/** How near to a wall a label is on it, in squares. */
const ON_WALL = 0.04;
/** How far from the middle of a door it is looked what is there, in squares. */
const BESIDE_DOOR = 0.1;
/** The least squares of a space that ought to have a label. One without a door may be a pillar or rock, and is wider than one square. */
const LEAST = { door: 2, closed: 6 };
/** The most rooms that are named beside such a space. */
const BESIDE = 3;

/** What was written, without what does not count. */
const tidy = (text: string) => {
  const words = text.trim().replace(/\s+/g, ' ');
  return /^[-–—−]$/.test(words) ? NO_ROOM : words.replace(/\s*[.:)]+$/, '') || words;
};
/** Labels that are the same have the same. */
export const labelKey = (text: string): string => tidy(text).toLowerCase();

/** How many squares a part of the map has on a side, by which lines are looked up, and how far about it the lines are taken in. */
const PART = 8;
const REACH = 3;

/** Finds the lines near a place without going through them all. */
function linesNear(lines: readonly RoomWall['c'][], gridSize: number): (x: number, y: number) => readonly RoomWall['c'][] {
  const parts = new Map<string, RoomWall['c'][]>();
  const partOf = (pixels: number, more = 0) => Math.floor((pixels / gridSize + more) / PART);
  for (const c of lines) {
    const [x1, y1, x2, y2] = c;
    for (let row = partOf(Math.min(y1, y2), -REACH); row <= partOf(Math.max(y1, y2), REACH); row++) {
      for (let col = partOf(Math.min(x1, x2), -REACH); col <= partOf(Math.max(x1, x2), REACH); col++) {
        const key = `${col} ${row}`;
        const part = parts.get(key);
        if (part) part.push(c);
        else parts.set(key, [c]);
      }
    }
  }
  return (x, y) => parts.get(`${partOf(x)} ${partOf(y)}`) ?? [];
}

/** The runs of the squares that each area has. `areas` gives the area of every square. */
function runsOf(areas: Int32Array, count: number): number[][] {
  const runs: number[][] = Array.from({ length: count }, () => []);
  for (let at = 0; at < areas.length; ) {
    const area = areas[at]!;
    const first = at;
    while (at < areas.length && areas[at] === area) at++;
    runs[area]?.push(first, at - first);
  }
  return runs;
}

/** `width` and `height` are those of the picture. */
export function roomsOf({ width, height, gridSize, walls, labels }: { width: number; height: number; gridSize: number; walls: readonly RoomWall[]; labels: readonly DrawnLabel[] }): { map: RoomsOfMap; findings: Finding[]; floor: Floor } {
  const doors = walls.filter(({ door }) => door !== 0);
  const bounds = walls.filter(({ door, move }) => door !== 0 || move !== 0).map(({ c }) => c);
  const map = walkable({ width, height, gridSize, lines: bounds, aside: true, diagonal: true });
  const { columns, rows, next } = map;
  const total = columns * rows;
  const squareOf = (at: number): Square => ({ col: at % columns, row: Math.floor(at / columns) });

  const nearTo = linesNear(bounds, gridSize);
  /** The nearest square that can be reached straight from a place. None if that is outside, or shut in more narrowly than a square. */
  const squareAt = (x: number, y: number): number | undefined => {
    const [col, row] = [Math.floor(x / gridSize), Math.floor(y / gridSize)];
    if (col < 0 || row < 0 || col >= columns || row >= rows) return undefined;
    const near = nearTo(x, y);
    return [-1, 0, 1]
      .flatMap((down) => [-1, 0, 1].map((over) => ({ col: col + over, row: row + down })))
      .filter((square) => square.col >= 0 && square.row >= 0 && square.col < columns && square.row < rows)
      .map((square) => ({ at: square.row * columns + square.col, x: (square.col + ASIDE) * gridSize, y: (square.row + ASIDE) * gridSize }))
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))
      .find((square) => !near.some(([x1, y1, x2, y2]) => crosses(x1, y1, x2, y2, x, y, square.x, square.y)))?.at;
  };

  const findings: Finding[] = [];
  /** By the key of its label. A book can give several places of a map the same number: they are one room. */
  const byKey = new Map<string, number>();
  const rooms: { label: string; ats: number[] }[] = [];
  /** `room` is null for a corridor. */
  const seeds: { room: number | null; at: number }[] = [];
  let starts = 0;
  let start: number | undefined;
  for (const { text, x, y } of labels) {
    const label = tidy(text);
    const key = labelKey(text);
    if (!key) continue;
    if (key === START && ++starts > 1) continue;
    const at = nearTo(x, y).some((c) => distanceTo(c, x, y) < ON_WALL * gridSize) ? undefined : squareAt(x, y);
    if (at === undefined) findings.push({ kind: 'misplaced', label: key === START ? START : label });
    else if (key === START) start = at;
    else if (key === NO_ROOM) seeds.push({ room: null, at });
    else {
      const room = byKey.get(key) ?? rooms.push({ label, ats: [] }) - 1;
      byKey.set(key, room);
      seeds.push({ room, at });
    }
  }
  if (starts > 1) findings.unshift({ kind: 'twice', label: START });

  // The spaces: what can be reached from one another.
  const spaces = new Int32Array(total).fill(-1);
  const sizes: number[] = [];
  for (let at = 0; at < total; at++) {
    if (spaces[at] !== -1) continue;
    const reached = map.from([at]);
    for (const square of reached) spaces[square] = sizes.length;
    sizes.push(reached.size);
  }

  // Each square goes to the nearest label. The areas are the rooms by their place in `rooms`, and after them the passages.
  const areas = new Int32Array(total).fill(-1);
  const CORRIDOR = -2;
  const queue: number[] = [];
  for (const { room, at } of seeds) {
    // Two labels may be in one square.
    let free: number | undefined = at;
    if (areas[at] !== -1 && areas[at] !== (room ?? CORRIDOR)) {
      const around = new Set([at]);
      free = undefined;
      for (const square of around) {
        if (areas[square] === -1) {
          free = square;
          break;
        }
        for (const other of next(square)) around.add(other);
      }
    }
    if (room !== null) rooms[room]!.ats.push(free ?? at);
    if (free === undefined) continue;
    areas[free] = room ?? CORRIDOR;
    queue.push(free);
  }
  for (const at of queue) {
    for (const other of next(at)) {
      if (areas[other] !== -1) continue;
      areas[other] = areas[at]!;
      queue.push(other);
    }
  }
  let count = rooms.length;
  for (let at = 0; at < total; at++) {
    if (areas[at]! >= 0) continue;
    const around = new Set([at]);
    for (const square of around) {
      areas[square] = count;
      for (const other of next(square)) if (areas[other]! < 0) around.add(other);
    }
    count++;
  }

  /** Which place of its room each square is in: those that are joined within it have the same. All others are 0, as a passage is always one. */
  const places = new Int32Array(total);
  const placesOf = rooms.map(({ ats }, room) => {
    let count = 0;
    for (const middle of ats) {
      if (areas[middle] !== room || places[middle]) continue;
      count++;
      const around = new Set([middle]);
      for (const at of around) {
        places[at] = count;
        for (const other of next(at)) if (areas[other] === room) around.add(other);
      }
    }
    return count;
  });
  placesOf.forEach((count, room) => {
    if (count > 1) findings.push({ kind: 'places', label: rooms[room]!.label, count });
  });

  const found: { from: number; to: number; by: Way['by']; at: number }[] = [];
  const doorways: Floor['doors'] = [];
  const joined = new Set(seeds.map(({ at }) => spaces[at]!));
  /** By how each door joins two areas. */
  for (const { c: [x1, y1, x2, y2], door, ds } of doors) {
    const long = Math.hypot(x2 - x1, y2 - y1);
    if (!long) continue;
    const [across, down] = [(-(y2 - y1) / long) * gridSize * BESIDE_DOOR, ((x2 - x1) / long) * gridSize * BESIDE_DOOR];
    const sides = [1, -1].map((side) => squareAt((x1 + x2) / 2 + side * across, (y1 + y2) / 2 + side * down));
    const [one, other] = sides.filter((at) => at !== undefined).sort((a, b) => areas[a]! - areas[b]!);
    if (one === undefined || other === undefined) continue;
    for (const at of [one, other]) joined.add(spaces[at]!);
    if (door === 1) doorways.push([one, other]);
    if (areas[one] === areas[other]) continue;
    const way = { from: areas[one]!, to: areas[other]!, by: door === 2 ? 'secret' : ds === 2 ? 'locked' : 'door', at: one } as const;
    const isNear = (at: number) => Math.max(Math.abs(squareOf(at).col - squareOf(one).col), Math.abs(squareOf(at).row - squareOf(one).row)) <= 1;
    // The other wing of the same door.
    if (!found.some(({ from, to, by, at }) => from === way.from && to === way.to && by === way.by && isNear(at))) found.push(way);
  }
  const borders = new Map<string, { from: number; to: number; squares: number[] }>();
  for (let at = 0; at < total; at++) {
    for (const other of next(at)) {
      const [from, to] = [areas[at]!, areas[other]!];
      if (from >= to) continue;
      const key = `${from} ${places[at]} ${to} ${places[other]}`;
      const border = borders.get(key) ?? { from, to, squares: [] };
      border.squares.push(at);
      borders.set(key, border);
    }
  }
  for (const { from, to, squares } of borders.values()) {
    const all = squares.map(squareOf);
    const [col, row] = [all.reduce((sum, place) => sum + place.col, 0) / all.length, all.reduce((sum, place) => sum + place.row, 0) / all.length];
    const far = (at: number) => Math.hypot(squareOf(at).col - col, squareOf(at).row - row);
    found.push({ from, to, by: 'open', at: squares.reduce((best, at) => (far(at) < far(best) ? at : best)) });
  }
  found.sort((a, b) => a.from - b.from || a.to - b.to || a.at - b.at);
  // Only those that a way leads to have a number.
  const passages = [...new Set(found.flatMap(({ from, to }) => [from, to]).filter((area) => area >= rooms.length))];
  const ways = found.map(({ from, to, by, at }): Way => {
    const through = [from, to].filter((area) => area >= rooms.length).map((area) => passages.indexOf(area) + 1);
    const between = [rooms[from]?.label ?? null, rooms[to]?.label ?? null] as Way['between'];
    return { between, by, at: squareOf(at), ...(through.length && { passages: through }) };
  });

  const inSpace = new Map<number, Set<string>>();
  for (const { label, ats } of rooms) for (const at of ats) inSpace.set(spaces[at]!, (inSpace.get(spaces[at]!) ?? new Set()).add(label));
  for (const together of inSpace.values()) if (together.size > 1) findings.push({ kind: 'one space', labels: [...together] });

  // The outside of a building reaches the edge of the map.
  const named = new Set([...seeds.map(({ at }) => at), ...(start === undefined ? [] : [start]), ...map.edge].map((at) => spaces[at]!));
  const isWide = new Set<number>();
  const nextTo = new Map<number, Set<string>>();
  for (let at = 0; at < total; at++) {
    const space = spaces[at]!;
    if (named.has(space)) continue;
    const { col } = squareOf(at);
    if (col + 1 < columns && at + columns < total && next(at).includes(at + 1) && next(at).includes(at + columns) && next(at + columns + 1).includes(at + 1) && next(at + columns + 1).includes(at + columns)) isWide.add(space);
    const beside = nextTo.get(space) ?? new Set();
    nextTo.set(space, beside);
    for (const other of [at - columns, ...(col > 0 ? [at - 1] : []), ...(col + 1 < columns ? [at + 1] : []), at + columns]) {
      const room = rooms[areas[other] ?? -1];
      if (room) beside.add(room.label);
    }
  }
  for (const [space, beside] of nextTo) {
    const at = spaces.indexOf(space);
    const joined = found.filter(({ from, to }) => from === areas[at] || to === areas[at]);
    if (joined.length ? sizes[space]! < LEAST.door : sizes[space]! < LEAST.closed || !isWide.has(space)) continue;
    const byDoor = new Set(joined.flatMap(({ from }) => rooms[from]?.label ?? []));
    findings.push({ kind: 'no label', beside: [...(byDoor.size ? byDoor : beside)].slice(0, BESIDE), at: squareOf(at) });
  }

  const labelled = new Set(seeds.map(({ at }) => spaces[at]!));
  const outside = new Set(seeds.length ? map.edge.map((at) => spaces[at]!).filter((space) => !labelled.has(space)) : []);
  const runs = runsOf(areas, rooms.length);
  return {
    map: { columns, rows, rooms: rooms.map(({ label, ats }, i) => ({ label, middle: squareOf(Math.min(...ats)), squares: runs[i]! })), ways, ...(start !== undefined && { start: squareOf(start) }) },
    findings,
    floor: { kinds: [...spaces].map((space) => (outside.has(space) ? 'outside' : joined.has(space) ? 'joined' : 'shut')), areas, doors: doorways, next },
  };
}

/** All squares of a room, by row and then by column. */
export function squaresOf({ columns }: Pick<RoomsOfMap, 'columns'>, { squares }: Pick<Room, 'squares'>): Square[] {
  return squares.flatMap((first, i) => (i % 2 ? [] : Array.from({ length: squares[i + 1]! }, (_, n) => ({ col: (first + n) % columns, row: Math.floor((first + n) / columns) }))));
}

/** Gives for any square the label of its room, if it is in one. */
export function roomFinder({ columns, rows, rooms }: Pick<RoomsOfMap, 'columns' | 'rows' | 'rooms'>): (square: Square) => string | undefined {
  const areas = new Int32Array(columns * rows).fill(-1);
  rooms.forEach(({ squares }, room) => {
    for (let i = 0; i < squares.length; i += 2) areas.fill(room, squares[i], squares[i]! + squares[i + 1]!);
  });
  return ({ col, row }) => (col < 0 || row < 0 || col >= columns || row >= rows ? undefined : rooms[areas[row * columns + col]!]?.label);
}

/** Where one gets to from a room, by its label, or from a passage, by its number. To see which rooms a corridor leads to, ask again with its number. */
export function waysFrom({ ways }: Pick<RoomsOfMap, 'ways'>, place: string | number): { to: string | null; passage?: number; by: Way['by']; at: Square }[] {
  return ways.flatMap(({ between: [one, other], by, at, passages = [] }) => {
    // The null of a room and a corridor is always the second.
    const ends = [{ to: one, passage: one === null ? passages[0] : undefined }, { to: other, passage: other === null ? passages.at(-1) : undefined }];
    const isHere = ({ to, passage }: (typeof ends)[number]) => (typeof place === 'number' ? passage === place : to !== null && labelKey(to) === labelKey(place));
    const here = ends.findIndex(isHere);
    if (here < 0) return [];
    const { to, passage } = ends[1 - here]!;
    return [{ to, ...(passage !== undefined && { passage }), by, at }];
  });
}
