/**
 * Makes walls and doors of what a model said of a map (`floor-plan.ts`) and of what is drawn on it, and
 * checks them. The rooms are filled in on a raster, joined where they are open to each other or have a door,
 * and the walls are drawn around what is filled in.
 */
import { MAP_LIMITS, type Square, withoutGaps } from '@dungeon/shared';
import { type Canvas, createCanvas } from '@napi-rs/canvas';
import { clipped } from '../maps/clip';
import type { DoorKind, FloorPlan } from './floor-plan';

export type Point = readonly [x: number, y: number];
export type Line = [x1: number, y1: number, x2: number, y2: number];

/** What to do to the walls once a secret door is found. Until then nothing in them tells of it. */
export interface Secret {
  /** What is cut out of the walls on both sides of it. */
  open: Line[];
  /** The sides of the way through. */
  add: Line[];
  door: Line;
}
/** In squares, from the left upper corner of the picture. */
export interface Built {
  /** As they are if there are no secret doors. */
  lines: Line[];
  doors: { c: Line; kind: Exclude<DoorKind, 'secret'> }[];
  secrets: Secret[];
  /** Between two rooms, by their numbers here, that would be closed off from each other: the map shows no door there that could be read. Made as a secret door is. */
  ways: (Secret & { rooms: [number, number] })[];
  /** Those of the same part can be reached from each other without a secret door or such a way. The part is null if that cannot be told. */
  rooms: { label: string | null; outdoors: boolean; outline: Point[]; part: number | null }[];
  /** There are secret doors, whether or not a way through each could be made: a part may be one that players must find. */
  hides: boolean;
  /** The buildings that nobody can go into, as they are seen from the roof. Not there if the map shows its rooms. */
  solid?: Point[][];
}
/** Why walls cannot be used. It says nothing of the map. */
export type Problem = 'no inside' | 'no rooms' | 'misplaced' | 'cut off' | 'leaks' | 'doors' | 'too many' | 'hidden';

/** The cells of the raster along the side of a square. All lengths below are in cells, unless they say otherwise. */
const CELLS = 12;
/**
 * A side is moved to where it is lighter `away` inside than outside, by at least `least` of 255, no further than
 * `reach`. An edge further off has to be clearer, by `far` a cell. The ends of a side, a share of it, do not count.
 * That tells it no better than by `away`, so it is then looked for again from `close` by, and is in the middle of
 * the places that are nearly (`nearly`) as clear as the clearest.
 */
const SNAP = { away: 3, close: 1, nearly: 0.9, least: 25, reach: 0.6 * CELLS, step: 0.5, far: 0.5, ends: 0.1 };
/**
 * An outline meets the drawing where it gets darker or lighter by `least` within `reach` of a side. At least this
 * `share` of the sides has to. On nine maps it was 85% or more, and 56% or less with the outlines moved or scaled.
 */
const DRAWN = { away: 2, least: 20, reach: 4, share: 0.7 };
/** How far a corner may get from where it was: about as far as a side is moved. */
const ASTRAY = 0.75 * CELLS;
/** A side is not moved where a door takes up more than this share of it: what is dark there is the door. */
const DOOR_SHARE = 0.4;
/** Two sides whose directions differ less than this (the sine) go on into each other. */
const STRAIGHT = 0.2;
/** Outlines no further apart than this touch. */
const TOUCH = 1;
/** They have to touch for at least so long: at a corner is no way through. */
const LEAST_OPENING = CELLS / 2;
/** How far the sides of rooms that touch can have been moved apart. */
const MOVED = 0.8 * CELLS;
/** How far the ground around a building may be drawn over it where it is open to it. */
const OVERLAP = CELLS / 3;
/** Half of the thickest wall that a door goes through. */
const THROUGH = 1.5 * CELLS;
/** How far a door may be given beside its wall, and how close one is to a wall that has nothing behind it. */
const BESIDE = { wall: CELLS / 2, end: CELLS / 4 };
/** How much further from one end of a door to the other the way through it may reach, where the walls are not even. */
const UNEVEN = CELLS / 3;
/** A door stands at least this far inside its wall, if that is thick enough. */
const WITHIN = 1.5;
/** Two doors whose middles are no further apart are one. */
const SAME_DOOR = CELLS / 3;
/** A door ends in the corner of a wall that is this near. */
const CORNER = 1;
/** How far the walls may be from the edge of the raster, so that they have few corners. */
const SMOOTH = 1.1;
/** A secret door turns no further from its wall than this (the cosine), and is no narrower than these: a share of what was given, and cells. */
const ON_WALL = 0.75;
const NARROWEST = { share: 0.4, cells: CELLS / 4 };
/** The parts of a face go on into each other if they turn no more than this (the tangent), or stay as near to it as this. */
const TURN = { most: 0.5, ragged: 2 };
/** How far a line may be from a face that the raster shows there. */
const NEAR_FACE = 2.5;
/** How far a gap may be from its wall. In a scene it is a pixel or two. */
const OFF_WALL = 0.4;
/** The cells of the check along one of the raster. */
const FINE = 2;
/** What the walls have to do. */
const CHECK = { leaked: 0.01, lostDoors: 0.25 };
/** Of a map with at least so many rooms, no more than this share may be closed off each by itself. */
const ALONE = { least: 4, most: 0.5 };
/** A way that the map does not show is this long at the most, and may be that much narrower than it should. */
const WAY = { most: 2 * CELLS, narrower: 0.8 };
/** Ground out of doors that is smaller, in cells, and leads nowhere is no place. */
const SCRAP = CELLS ** 2;

const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
const lengthOf = ([a, b, c, d]: Line) => Math.hypot(c - a, d - b);
const between = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const sidesOf = (points: readonly Point[]): [Point, Point][] => points.map((point, i) => [point, points[(i + 1) % points.length]!]);
const areaOf = (outline: Point[]) => Math.abs(sidesOf(outline).reduce((sum, [[x, y], [a, b]]) => sum + x * b - a * y, 0)) / 2;

function toSide([px, py]: Point, [x, y]: Point, [a, b]: Point): number {
  const t = Math.max(0, Math.min(1, ((px - x) * (a - x) + (py - y) * (b - y)) / ((a - x) ** 2 + (b - y) ** 2 || 1)));
  return Math.hypot(px - x - t * (a - x), py - y - t * (b - y));
}

// These two run for millions of cells, so they make no lists.
function toOutline(point: Point, points: readonly Point[]): number {
  let near = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) near = Math.min(near, toSide(point, points[j]!, points[i]!));
  return near;
}

function isIn(points: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const one = points[i]!;
    const other = points[j]!;
    if (one[1] > y !== other[1] > y && x < ((other[0] - one[0]) * (y - one[1])) / (other[1] - one[1]) + one[0]) inside = !inside;
  }
  return inside;
}

function boxOf(points: readonly Point[], more = 0) {
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  return { left: Math.min(...xs) - more, right: Math.max(...xs) + more, top: Math.min(...ys) - more, bottom: Math.max(...ys) + more };
}

interface Door {
  kind: DoorKind;
  ends: [Point, Point];
  middle: Point;
  long: number;
  /** Along it, and across it. */
  along: Point;
  across: Point;
}
interface Room {
  /** By which the floor knows it (`owner`). */
  number: number;
  outdoors: boolean;
  label: string | null;
  plan: number;
  /** As the model gave it, and with its sides moved to the drawn edges. */
  given: Point[];
  points: Point[];
}

/** The map, a pixel a cell. */
function shadesOf(canvas: Canvas, size: number) {
  const scale = CELLS / size;
  const [width, height] = [Math.ceil(canvas.width * scale), Math.ceil(canvas.height * scale)];
  const ctx = createCanvas(width, height).getContext('2d');
  ctx.drawImage(canvas, 0, 0, canvas.width * scale, canvas.height * scale);
  const { data } = ctx.getImageData(0, 0, width, height);
  const at = (value: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(value)));
  return {
    width,
    height,
    grey: (x: number, y: number) => {
      const i = 4 * (at(y, height) * width + at(x, width));
      return (data[i]! * 3 + data[i + 1]! * 6 + data[i + 2]!) / 10;
    },
  };
}

/** The sides of a room, each with its direction out of the room. */
function outwards(points: Point[]) {
  const turn = Math.sign(sidesOf(points).reduce((sum, [[x, y], [a, b]]) => sum + x * b - a * y, 0));
  return sidesOf(points).map(([from, to]) => {
    const long = between(from, to) || 1;
    return { from, to, long, out: [((to[1] - from[1]) / long) * turn, (-(to[0] - from[0]) / long) * turn] as Point };
  });
}

/** How much darker it gets `off` a side, from `away` inside to `away` outside of there, in the middle of all places along it. */
function edgeAt({ from: [x, y], to: [a, b], long, out: [outX, outY] }: ReturnType<typeof outwards>[number], grey: (x: number, y: number) => number, off: number, away: number): number {
  const values: number[] = [];
  for (let t = SNAP.ends; t < 1 - SNAP.ends; t += 1 / long) {
    const [px, py] = [x + (a - x) * t + outX * off, y + (b - y) * t + outY * off];
    values.push(grey(px - away * outX, py - away * outY) - grey(px + away * outX, py + away * outY));
  }
  return values.sort((p, q) => p - q)[values.length >> 1]!;
}

/** Whether the outlines are where rooms are drawn: most of their long sides have an edge near, whichever side of it is darker. */
function isPlaced(rooms: { outdoors: boolean; given: Point[] }[], { width, height, grey }: ReturnType<typeof shadesOf>): boolean {
  let [all, met] = [0, 0];
  for (const side of rooms.filter(({ outdoors }) => !outdoors).flatMap(({ given }) => outwards(given))) {
    const [x, y] = [(side.from[0] + side.to[0]) / 2, (side.from[1] + side.to[1]) / 2];
    // Beyond the edge of the picture is nothing to see.
    if (side.long < CELLS || Math.min(x, y, width - x, height - y) <= DRAWN.reach) continue;
    all += side.long;
    for (let off = -DRAWN.reach; off <= DRAWN.reach; off += SNAP.step) {
      if (Math.abs(edgeAt(side, grey, off, DRAWN.away)) < DRAWN.least) continue;
      met += side.long;
      break;
    }
  }
  return met >= DRAWN.share * all;
}

/** How often an outline crosses or touches itself, other than where one side goes on into the next. */
function crossings(points: Point[]): number {
  const turn = ([x, y]: Point, [a, b]: Point, [p, q]: Point) => (a - x) * (q - y) - (b - y) * (p - x);
  const isApart = (a: number, b: number, c: number, d: number) => Math.max(a, b) < Math.min(c, d) || Math.max(c, d) < Math.min(a, b);
  const sides = sidesOf(points);
  return sides.flatMap(([a, b], i) => sides.slice(i + 2, i === 0 ? -1 : undefined).filter(([c, d]) =>
    !isApart(a[0], b[0], c[0], d[0]) && !isApart(a[1], b[1], c[1], d[1]) && turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0)).length;
}

/** Moves each long side of an outline to where the light floor meets the dark rock, if that is clear and near. */
export function snapped(points: Point[], doors: Door[], grey: (x: number, y: number) => number): Point[] {
  const moved = outwards(points).map((side) => {
    const { from, to, long, out: [outX, outY] } = side;
    const [[x, y], [a, b]] = [from, to];
    const isDoor = doors.some(({ ends, middle, long: wide }) =>
      wide > DOOR_SHARE * long && toSide(middle, from, to) < CELLS && ends.every(([p, q]) => Math.abs((p - x) * outX + (q - y) * outY) < CELLS));
    let by = 0;
    if (long >= CELLS && !isDoor) {
      const edge = (off: number, away: number) => edgeAt(side, grey, off, away);
      let best: number = SNAP.least;
      for (let off = -SNAP.reach; off <= SNAP.reach; off += SNAP.step) {
        const value = edge(off, SNAP.away) - Math.abs(off) * SNAP.far;
        if (value > best) [best, by] = [value, off];
      }
      if (best > SNAP.least) {
        const near = Array.from({ length: 1 + (2 * SNAP.away) / SNAP.step }, (_, i) => by - SNAP.away + i * SNAP.step).map((off) => ({ off, value: edge(off, SNAP.close) }));
        const top = Math.max(...near.map(({ value }) => value));
        const clear = near.filter(({ value }) => value >= SNAP.nearly * top);
        // Several edges that are as clear as each other tell nothing.
        if (top >= SNAP.least && clear.at(-1)!.off - clear[0]!.off <= 2 * SNAP.close) by = (clear[0]!.off + clear.at(-1)!.off) / 2;
      }
    }
    return { x: x + outX * by, y: y + outY * by, dx: (a - x) / long, dy: (b - y) / long, long, by };
  });
  // The corners are where the moved sides meet, unless that is far away, as it can be at a shallow angle.
  const corners = moved.map((side, i): Point => {
    const before = moved.at(i - 1)!;
    const cross = before.dx * side.dy - before.dy * side.dx;
    if (Math.abs(cross) < STRAIGHT) return [side.x, side.y];
    const t = ((side.x - before.x) * side.dy - (side.y - before.y) * side.dx) / cross;
    const meet: Point = [before.x + before.dx * t, before.y + before.dy * t];
    // At a right angle it is as far as both were moved.
    const most = Math.max(ASTRAY, 1.01 * Math.hypot(before.by, side.by));
    if (between(meet, points[i]!) <= most) return meet;
    const middle: Point = [(before.x + before.dx * before.long + side.x) / 2, (before.y + before.dy * before.long + side.y) / 2];
    return between(middle, points[i]!) <= most ? middle : points[i]!;
  });
  return crossings(corners) > crossings(points) ? points : corners;
}

/** What can be stood on, a byte a cell. */
class Floor {
  readonly cells: Uint8Array;
  /** The room that each cell is in, by the first, or -1. */
  readonly owner: Int16Array;

  constructor(readonly width: number, readonly height: number) {
    this.cells = new Uint8Array(width * height);
    this.owner = new Int16Array(width * height).fill(-1);
  }

  private at(x: number, y: number): number {
    const [column, row] = [Math.floor(x), Math.floor(y)];
    return column < 0 || row < 0 || column >= this.width || row >= this.height ? -1 : row * this.width + column;
  }
  has(x: number, y: number): boolean {
    const at = this.at(x, y);
    return at >= 0 && this.cells[at] === 1;
  }
  ownerAt(x: number, y: number): number {
    const at = this.at(x, y);
    return at < 0 ? -1 : this.owner[at]!;
  }
  put(x: number, y: number, value: 0 | 1): void {
    const at = this.at(x, y);
    if (at >= 0) this.cells[at] = value;
  }

  copy(): Floor {
    const other = new Floor(this.width, this.height);
    other.cells.set(this.cells);
    other.owner.set(this.owner);
    return other;
  }

  /** The ground out of doors goes last, and leaves room for a wall around what is indoors. */
  fill(rooms: Room[]): void {
    for (const outdoors of [false, true]) {
      for (const [r, { points }] of rooms.entries()) {
        if (rooms[r]!.outdoors !== outdoors) continue;
        const { left, right, top, bottom } = boxOf(points);
        for (let y = Math.max(0, Math.floor(top)); y < Math.min(this.height, bottom); y++) {
          for (let x = Math.max(0, Math.floor(left)); x < Math.min(this.width, right); x++) {
            if (!isIn(points, x + 0.5, y + 0.5) || (outdoors && this.isByHouse(rooms, x, y))) continue;
            this.put(x, y, 1);
            if (this.ownerAt(x, y) < 0) this.owner[this.at(x, y)] = r;
          }
        }
      }
    }
  }
  private isByHouse(rooms: Room[], x: number, y: number): boolean {
    for (let j = y - 1; j <= y + 1; j++) {
      for (let i = x - 1; i <= x + 1; i++) if (rooms[this.ownerAt(i, j)]?.outdoors === false) return true;
    }
    return false;
  }
}

/** The places along a side of one room where it touches another, half a cell apart, in runs. */
function touching(from: Point, to: Point, other: Room, isApart: boolean): Point[][] {
  const long = between(from, to);
  const near = boxOf(other.given, OVERLAP);
  const runs: Point[][] = [[]];
  for (let t = 1; t < long - 1; t += 0.5) {
    const point: Point = [from[0] + ((to[0] - from[0]) * t) / long, from[1] + ((to[1] - from[1]) * t) / long];
    const [x, y] = point;
    const isNear = x >= near.left && x <= near.right && y >= near.top && y <= near.bottom;
    // A wall of a house stands in the ground around it, and is only open to that where that ends at it.
    if (isNear && (toOutline(point, other.given) <= TOUCH || (isIn(other.given, x, y) && (!isApart || toOutline(point, other.given) <= OVERLAP)))) runs.at(-1)!.push(point);
    else if (runs.at(-1)!.length) runs.push([]);
  }
  // At a corner is no way through.
  return runs.filter((run) => run.length >= LEAST_OPENING);
}

/**
 * Where two rooms touch as they were given, and no door is, they are open to each other, though their sides
 * were moved. Where a door is, a thin wall stands between them, if there is none.
 */
function join(floor: Floor, rooms: Room[], doors: Door[]): void {
  const filled: Point[] = [];
  const divided: Point[] = [];
  for (const [r, mine] of rooms.entries()) {
    const box = boxOf(mine.given, OVERLAP);
    for (const [k, theirs] of rooms.entries()) {
      const other = boxOf(theirs.given);
      if (r === k || box.right < other.left || box.left > other.right || box.bottom < other.top || box.top > other.bottom) continue;
      for (const [from, to] of sidesOf(mine.given)) {
        const long = between(from, to);
        if (!long) continue;
        const [ux, uy] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
        /** The cells across the side at a place. */
        const over = ([x, y]: Point) => {
          const line: Point[] = [];
          for (let off = -MOVED; off <= MOVED; off += 0.5) line.push([x - uy * off, y + ux * off]);
          return line;
        };
        for (const run of touching(from, to, theirs, mine.outdoors !== theirs.outdoors)) {
          // A secret one has to be in that very wall: what is near it must not show that it is there.
          const isBetween = ({ kind, ends, middle, along }: Door) => kind === 'secret'
            ? toSide(middle, run[0]!, run.at(-1)!) < CELLS / 2 && Math.abs(along[0] * ux + along[1] * uy) > ON_WALL
            : run.some((point) => toSide(point, ...ends) < CELLS / 2);
          if (!doors.some(isBetween)) {
            for (const point of run) {
              const line = over(point);
              const [first, last] = [line.findIndex((cell) => floor.has(...cell)), line.findLastIndex((cell) => floor.has(...cell))];
              if (first >= 0) filled.push(...line.slice(first, last + 1));
            }
          } else if (r < k) {
            const [start, end] = [run[0]!, run.at(-1)!];
            const whole = [...run];
            // To the corners and a little on, as what is left there would be a way around the door.
            for (let t = 0.5; t <= 3; t += 0.5) whole.push([start[0] - ux * t, start[1] - uy * t], [end[0] + ux * t, end[1] + uy * t]);
            for (const point of whole) {
              const line = over(point);
              line.forEach((cell, i) => {
                const pair = [floor.ownerAt(...cell), floor.ownerAt(...(line[i + 1] ?? cell))];
                if (pair.includes(r) && pair.includes(k)) divided.push(cell);
              });
            }
          }
        }
      }
    }
  }
  for (const cell of filled) floor.put(...cell, 1);
  for (const cell of divided) floor.put(...cell, 0);
}

/** What is wall across a door at one place: where the floor begins on both sides of it. */
interface Span {
  back: number;
  front: number;
}

/** The wall at a place, from floor to floor. Null if there is no floor on one side of it. */
function spanAt(isFloor: (off: number) => boolean, from: number): Span | null {
  let [back, front] = [from, from];
  while (back >= -THROUGH && !isFloor(back)) back -= 0.5;
  while (front <= THROUGH && !isFloor(front)) front += 0.5;
  return back < -THROUGH || front > THROUGH ? null : { back, front };
}

/** The wall that a door is in. Nothing between its floors if it stands in the open, and null if it leads nowhere. */
function wallOf(isFloor: (off: number) => boolean): Span | null {
  if (!isFloor(0)) return spanAt(isFloor, 0);
  let isEnd = false;
  for (let off = 0.5; off <= BESIDE.wall; off += 0.5) {
    for (const from of [off, -off]) {
      if (isFloor(from)) continue;
      const span = spanAt(isFloor, from);
      if (span) return span;
      isEnd ||= off <= BESIDE.end;
    }
  }
  return isEnd ? null : { back: 0, front: 0 };
}

/** Whether a door is in the wall of a room and there is none behind it: it leads out of the drawing, or to what is not drawn. */
function leadsOut(floor: Floor, rooms: Room[], { ends, middle: [x, y], along, across: [nx, ny] }: Door): boolean {
  if (wallOf((off) => floor.has(x + nx * off, y + ny * off))) return false;
  return rooms.some(({ points }) => {
    if (ends.some((end) => toOutline(end, points) > BESIDE.wall)) return false;
    const [from, to] = sidesOf(points).sort((a, b) => toSide([x, y], ...a) - toSide([x, y], ...b))[0]!;
    return Math.abs((to[0] - from[0]) * along[0] + (to[1] - from[1]) * along[1]) > ON_WALL * between(from, to);
  });
}

/** Makes the way through a door and gives where the door stands across it, or null if it has no floor on both sides. */
function passage(floor: Floor, { middle: [x, y], along: [ux, uy], across: [nx, ny], long }: Door): number | null {
  const isFloor = (t: number) => (off: number) => floor.has(x + ux * t + nx * off, y + uy * t + ny * off);
  const span = wallOf(isFloor(0));
  if (!span) return null;
  const half = long / 2;
  let { back, front } = span;
  const centre = (back + front) / 2;
  if (front - back > 0.5) {
    for (let t = 1 - half; t < half; t++) {
      const there = isFloor(t)(centre) ? null : spanAt(isFloor(t), centre);
      if (!there) continue;
      if (there.back >= span.back - UNEVEN) back = Math.min(back, there.back);
      if (there.front <= span.front + UNEVEN) front = Math.max(front, there.front);
    }
  }
  const around = Math.ceil(half + Math.max(front, -back)) + 2;
  for (let row = Math.floor(y - around); row <= y + around; row++) {
    for (let column = Math.floor(x - around); column <= x + around; column++) {
      const [vx, vy] = [column + 0.5 - x, row + 0.5 - y];
      const [t, off] = [vx * ux + vy * uy, vx * nx + vy * ny];
      if (Math.abs(t) <= half && off >= back - 1 && off <= front + 1) floor.put(column, row, 1);
    }
  }
  if (front - back <= 0.5) return 0;
  return span.front - span.back < 2 * WITHIN ? centre : Math.max(span.back + WITHIN, Math.min(span.front - WITHIN, 0));
}

/** The corners of a line that stay when it may be off by `by`. */
function simple(points: Point[], by: number): Point[] {
  const [first, last] = [points[0]!, points.at(-1)!];
  let [far, at] = [0, 0];
  for (let i = 1; i < points.length - 1; i++) {
    const off = toSide(points[i]!, first, last);
    if (off > far) [far, at] = [off, i];
  }
  return far <= by ? [first, last] : [...simple(points.slice(0, at + 1), by).slice(0, -1), ...simple(points.slice(at), by)];
}

/** Lines around all of the floor. */
function around(floor: Floor): Line[] {
  const wide = floor.width + 1;
  const next = new Map<number, Point[]>();
  const add = (x: number, y: number, to: Point) => {
    const key = y * wide + x;
    const there = next.get(key);
    if (there) there.push(to);
    else next.set(key, [to]);
  };
  for (let y = 0; y < floor.height; y++) {
    for (let x = 0; x < floor.width; x++) {
      if (!floor.has(x, y)) continue;
      if (!floor.has(x, y - 1)) add(x, y, [x + 1, y]);
      if (!floor.has(x + 1, y)) add(x + 1, y, [x + 1, y + 1]);
      if (!floor.has(x, y + 1)) add(x + 1, y + 1, [x, y + 1]);
      if (!floor.has(x - 1, y)) add(x, y + 1, [x, y]);
    }
  }
  const lines: Line[] = [];
  for (const [key, open] of next) {
    while (open.length) {
      const loop: Point[] = [[key % wide, Math.floor(key / wide)]];
      for (let to = open.pop(); to; to = next.get(to[1] * wide + to[0])?.pop()) loop.push(to);
      const corners = simple(loop, SMOOTH);
      corners.slice(1).forEach((to, i) => lines.push([...corners[i]!, ...to]));
    }
  }
  return lines;
}

/** Where a door ends: at the first wall from its middle that way, which gets a corner there. Undefined if none is near. */
function endOf(lines: Line[], [x, y]: Point, [ux, uy]: Point, most: number): Point | undefined {
  let [near, which] = [most, -1];
  for (const [i, [a, b, c, d]] of lines.entries()) {
    const [vx, vy] = [c - a, d - b];
    const cross = ux * vy - uy * vx;
    if (Math.abs(cross) < 1e-9) continue;
    const t = ((a - x) * vy - (b - y) * vx) / cross;
    const s = ((a - x) * uy - (b - y) * ux) / cross;
    if (t > 0.25 && t < near && s >= -0.001 && s <= 1.001) [near, which] = [t, i];
  }
  const line = lines[which];
  if (!line) return undefined;
  const at: Point = [x + ux * near, y + uy * near];
  const [from, to]: Point[] = [[line[0], line[1]], [line[2], line[3]]];
  const corner = [from!, to!].sort((p, q) => between(p, at) - between(q, at))[0]!;
  if (between(corner, at) < CORNER) return corner;
  lines.splice(which, 1, [...from!, ...at], [...at, ...to!]);
  return at;
}

/** The middle of the place in a room that is farthest from its sides, among those with floor. If it can be, not in another that lies in it, as a house does in its garden. */
function deepest(floor: Floor, { points, number }: Room): Point | undefined {
  const { left, right, top, bottom } = boxOf(points);
  // Every cell of a small room, and fewer of a large one, which has more of them.
  const step = Math.max(1, Math.floor(Math.min(right - left, bottom - top) / 40));
  let [best, where, isOwn]: [number, Point | undefined, boolean] = [-1, undefined, false];
  for (let y = Math.max(0, Math.floor(top)) + 0.5; y < Math.min(floor.height, bottom); y += step) {
    for (let x = Math.max(0, Math.floor(left)) + 0.5; x < Math.min(floor.width, right); x += step) {
      if (!floor.has(x, y) || !isIn(points, x, y)) continue;
      const own = floor.ownerAt(x, y) === number;
      if (isOwn && !own) continue;
      const far = toOutline([x, y], points);
      if (far > best || own !== isOwn) [best, where, isOwn] = [far, [x, y], own];
    }
  }
  return where;
}

/** One side of a wall near a door: its corners by how far they are along the door (`t`) and across it (`off`). */
type Face = { at: Point; t: number; off: number }[];

/** Whether a line comes into an area. */
function meets(area: Point[], [a, b, c, d]: Line): boolean {
  const turn = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const [from, to]: [Point, Point] = [[a, b], [c, d]];
  return isIn(area, a, b) || isIn(area, c, d) || sidesOf(area).some(([p, q]) => turn(p, q, from) !== turn(p, q, to) && turn(from, to, p) !== turn(from, to, q));
}

/**
 * What a secret door does to the finished walls when it is found, and the way that is then open. Null if none can
 * be made that touches nothing else: neither other walls, nor `others`, the doors and ways that are there already.
 */
function secretOf(floor: Floor, lines: Line[], others: Line[], { middle: [x, y], along, across: [nx, ny], long }: Door): { secret: Secret; way: Point[] } | null {
  const span = wallOf((off) => floor.has(x + nx * off, y + ny * off));
  if (!span || span.front - span.back <= 0.5) return null;
  /** The line that the door faces, as near as can be to where the floor begins. */
  const facing = (off: number) => {
    let [near, which] = [NEAR_FACE, -1];
    for (const [i, [a, b, c, d]] of lines.entries()) {
      const [from, to] = [(a - x) * along[0] + (b - y) * along[1], (c - x) * along[0] + (d - y) * along[1]];
      if (from === to || Math.min(from, to) > 0 || Math.max(from, to) < 0) continue;
      const t = from / (from - to);
      const far = Math.abs((a + (c - a) * t - x) * nx + (b + (d - b) * t - y) * ny - off);
      if (far < near) [near, which] = [far, i];
    }
    return which;
  };
  const sides = [facing(span.back), facing(span.front)];
  if (sides.includes(-1) || sides[0] === sides[1]) return null;
  // The door goes along its wall, however it was given, unless that is too ragged to tell.
  const [ax, ay, bx, by] = sides.map((i) => lines[i]!).sort((a, b) => Math.hypot(b[2] - b[0], b[3] - b[1]) - Math.hypot(a[2] - a[0], a[3] - a[1]))[0]!;
  const length = Math.hypot(bx - ax, by - ay);
  const turned = ((bx - ax) * along[0] + (by - ay) * along[1]) / length;
  if (length >= long && Math.abs(turned) < ON_WALL) return null;
  const [ux, uy] = length < long ? along : [((bx - ax) / length) * Math.sign(turned), ((by - ay) / length) * Math.sign(turned)];
  const corner = (at: Point): Face[number] => ({ at, t: (at[0] - x) * ux + (at[1] - y) * uy, off: (at[1] - y) * ux - (at[0] - x) * uy });
  const half = long / 2;
  const own = new Set(sides);

  /** The face that a line is part of, as far as it goes on without a corner. */
  const faceOf = (i: number): Face => {
    const [a, b, c, d] = lines[i]!;
    const face = [corner([a, b]), corner([c, d])].sort((p, q) => p.t - q.t);
    const level = (face[0]!.off + face[1]!.off) / 2;
    for (const way of [-1, 1]) {
      for (;;) {
        const end = way < 0 ? face[0]! : face.at(-1)!;
        if (end.t * way >= half) break;
        const next = lines.flatMap(([p, q, v, w], k) => (own.has(k) ? [] : same([p, q], end.at) ? [{ k, to: corner([v, w]) }] : same([v, w], end.at) ? [{ k, to: corner([p, q]) }] : []));
        const [{ k, to } = { k: -1, to: end }] = next;
        const on = (to.t - end.t) * way;
        if (next.length !== 1 || on <= 0 || (Math.abs(to.off - end.off) > TURN.most * on && Math.abs(to.off - level) > TURN.ragged) || Math.abs(to.off - level) > UNEVEN) break;
        own.add(k);
        if (way < 0) face.unshift(to);
        else face.push(to);
      }
    }
    return face;
  };
  const [back, front] = [faceOf(sides[0]!), faceOf(sides[1]!)];
  /** The place on a face, or its corner if that is as good as there. */
  const on = (face: Face, t: number): Face[number] => {
    const near = face.find((point) => Math.abs(point.t - t) < CORNER / 2);
    if (near) return near;
    const i = face.findIndex((point) => point.t >= t);
    const [from, to] = [face[i - 1], face[i]];
    if (!from || !to) return to ?? face.at(-1)!;
    const part = (t - from.t) / (to.t - from.t);
    return { at: [from.at[0] + (to.at[0] - from.at[0]) * part, from.at[1] + (to.at[1] - from.at[1]) * part], t, off: from.off + (to.off - from.off) * part };
  };
  const [least, most] = [Math.max(-half, back[0]!.t, front[0]!.t), Math.min(half, back.at(-1)!.t, front.at(-1)!.t)];
  // Narrower if something is beside it.
  for (const share of [1, 0.75, 0.5]) {
    const wide = (most - least) * share;
    if (wide < Math.max(NARROWEST.cells, NARROWEST.share * long)) break;
    const [from, to] = share === 1 ? [least, most] : [(least + most - wide) / 2, (least + most + wide) / 2];
    const part = (face: Face) => {
      const [first, last] = [on(face, from), on(face, to)];
      return [first, ...face.filter(({ t }) => t > first.t && t < last.t), last];
    };
    const [one, other] = [part(back), part(front)];
    const area = [...one, ...other.reverse()].map(({ at }) => at);
    const centre = [area.reduce((sum, [p]) => sum + p, 0) / area.length, area.reduce((sum, [, q]) => sum + q, 0) / area.length] as const;
    const sized = (by: number) => area.map(([p, q]): Point => [centre[0] + (p - centre[0]) * by, centre[1] + (q - centre[1]) * by]);
    const [inner, outer] = [sized(0.98), sized(1.05)];
    if (lines.some((line, i) => !own.has(i) && meets(inner, line)) || others.some((line) => meets(outer, line))) continue;
    const joined = (points: Face): Line[] => points.slice(1).map(({ at }, i) => [...points[i]!.at, ...at]);
    /** Where the door ends: in the wall, if that is thick enough, and as near to where it was given as can be. */
    const jamb = (t: number) => {
      const [p, q] = [on(back, t), on(front, t)];
      const off = q.off - p.off < 2 * WITHIN ? (p.off + q.off) / 2 : Math.max(p.off + WITHIN, Math.min(q.off - WITHIN, 0));
      const share = q.off === p.off ? 0.5 : (off - p.off) / (q.off - p.off);
      const at: Point = [p.at[0] + (q.at[0] - p.at[0]) * share, p.at[1] + (q.at[1] - p.at[1]) * share];
      return { at, sides: [[...p.at, ...at], [...at, ...q.at]] as Line[] };
    };
    const [start, end] = [jamb(from), jamb(to)];
    return { secret: { open: [...joined(one), ...joined(other)], add: [...start.sides, ...end.sides], door: [...start.at, ...end.at] }, way: area };
  }
  return null;
}

/** Goes from every room as far as these lines let one: gives the part that each comes to, or null, and how much was not floor. */
function explore(floor: Floor, rooms: Room[], lines: Line[]): { parts: (number | null)[]; leaked: number } {
  const [width, height] = [floor.width * FINE, floor.height * FINE];
  /** 0 if nobody was there, -1 for a wall, or the number of the part. */
  const part = new Int16Array(width * height);
  const cell = (x: number, y: number) => Math.min(height - 1, Math.max(0, Math.floor(y * FINE))) * width + Math.min(width - 1, Math.max(0, Math.floor(x * FINE)));
  for (const [x1, y1, x2, y2] of lines) {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * FINE * 3) || 1;
    for (let i = 0; i <= steps; i++) part[cell(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps)] = -1;
  }
  let [count, reached, leaked] = [0, 0, 0];
  const parts = rooms.map((room) => {
    const middle = deepest(floor, room);
    const start = middle && cell(...middle);
    if (start === undefined || part[start]! < 0) return null;
    if (!part[start]) {
      part[start] = ++count;
      const open = [start];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        const x = at % width;
        const isFloor = floor.has(x / FINE, Math.floor(at / width) / FINE);
        reached++;
        if (!isFloor) leaked++;
        for (const next of [x ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
          if (next < 0 || next >= part.length || part[next]) continue;
          part[next] = count;
          open.push(next);
        }
      }
    }
    return part[start];
  });
  return { parts, leaked: reached && leaked / reached };
}

interface Between {
  door: Door;
  /** From wall to wall. */
  far: number;
  /** By their numbers. */
  rooms: [number, number];
}

/** The straight ways over rock or wall between two rooms of one plan that are in different parts, the shortest first. */
function waysBetween(floor: Floor, rooms: Room[], parts: (number | null)[], lines: Line[]): Between[] {
  const widths = rooms.map((room) => {
    const middle = deepest(floor, room);
    return middle ? Math.min(CELLS, 2 * toOutline(middle, room.points)) : 0;
  });
  const isBetween = (a: number, b: number) => a >= 0 && b >= 0 && parts[a] !== null && parts[b] !== null && parts[a] !== parts[b] && rooms[a]!.plan === rooms[b]!.plan;
  const ways: Between[] = [];
  for (const [a, b, c, d] of lines) {
    const long = Math.hypot(c - a, d - b);
    const [ux, uy] = [(c - a) / long, (d - b) / long];
    // The floor lies on the right of each line, as `around` goes, so this is out of it.
    const [nx, ny] = [uy, -ux];
    /** The next room straight across from a place on the line, if there is one near. */
    const across = (t: number) => {
      const [x, y] = [a + ux * t, b + uy * t];
      let off = -2;
      while (off <= 2 && floor.has(x + nx * off, y + ny * off)) off += 0.5;
      const from = floor.ownerAt(x + nx * (off - 0.5), y + ny * (off - 0.5));
      const start = off;
      while (off - start <= WAY.most && !floor.has(x + nx * off, y + ny * off)) off += 0.5;
      const to = floor.ownerAt(x + nx * off, y + ny * off);
      return off - start <= WAY.most && isBetween(from, to) ? { t, from, to, near: start, far: off - start } : undefined;
    };
    const run: NonNullable<ReturnType<typeof across>>[] = [];
    /** One way for each place where it is about as short as can be, those in the middle first. */
    const end = () => {
      const { from, to } = run[0] ?? { from: 0, to: 0 };
      const width = Math.min(widths[from]!, widths[to]!);
      const wide = Math.min(run.length, Math.max(1, Math.round(width)));
      const windows = run.slice(0, run.length - wide + 1).map((_, i) => {
        const part = run.slice(i, i + wide);
        return { i, middle: part[wide >> 1]!, far: Math.max(...part.map((one) => one.far)) };
      });
      const centre = (windows.length - 1) / 2;
      windows.sort((p, q) => Math.round(p.far) - Math.round(q.far) || Math.abs(p.i - centre) - Math.abs(q.i - centre));
      for (const { middle: { t, near, far }, far: most } of windows.filter((_, i) => i % (CELLS / 4) === 0)) {
        const middle: Point = [a + ux * t + nx * (near + far / 2), b + uy * t + ny * (near + far / 2)];
        const ends: Door['ends'] = [[middle[0] - (ux * width) / 2, middle[1] - (uy * width) / 2], [middle[0] + (ux * width) / 2, middle[1] + (uy * width) / 2]];
        ways.push({ door: { kind: 'secret', ends, middle, long: width, along: [ux, uy], across: [-uy, ux] }, far: Math.round(most), rooms: [from, to] });
      }
      run.length = 0;
    };
    for (let t = 0.5; t < long; t++) {
      const one = across(t);
      const last = run.at(-1);
      if (last && (one?.from !== last.from || one.to !== last.to)) end();
      if (one) run.push(one);
    }
    if (run.length) end();
  }
  return ways.sort((p, q) => p.far - q.far);
}

const inSquares = ([x, y]: Point): Point => [x / CELLS, y / CELLS];

/** Walls all round what was given as rooms, and nothing in them. Without open ground in the answer all of the map is that. */
function blocksOf(rooms: Room[], width: number, height: number): Built {
  const [houses, grounds] = [false, true].map((outdoors) => rooms.filter((room) => room.outdoors === outdoors)) as [Room[], Room[]];
  const floor = new Floor(width, height);
  floor.fill(houses);
  join(floor, houses, []);
  const open = grounds.length ? grounds : [{ label: null, given: [[0, 0], [width, 0], [width, height], [0, height]] as Point[] }];
  return {
    lines: around(floor).map((line) => line.map((value) => value / CELLS) as Line),
    doors: [], secrets: [], ways: [], hides: false,
    rooms: open.map(({ label, given }) => ({ label, outdoors: true, outline: given.map(inSquares), part: 1 })),
    solid: houses.map(({ given }) => given.map(inSquares)),
  };
}

/** `size` is how many pixels of the picture a square is. `asSolid`: a person says that its buildings are seen from the roof. */
export function buildWalls(canvas: Canvas, plan: FloorPlan, size: number, asSolid = false): Built | { problem: Problem } {
  if (!plan.inside) return { problem: 'no inside' };
  if (!plan.rooms.length || (asSolid && plan.rooms.every(({ outdoors }) => outdoors))) return { problem: 'no rooms' };
  // A block where players see nothing would tell of it.
  if (asSolid && plan.doors.some(({ kind }) => kind === 'secret')) return { problem: 'hidden' };
  const shades = shadesOf(canvas, size);
  const { width, height, grey } = shades;
  const place = ({ x, y }: { x: number; y: number }): Point => [(x * canvas.width * CELLS) / size / 1_000, (y * canvas.height * CELLS) / size / 1_000];

  const outlines = plan.rooms.map(({ outline, ...room }, number) => ({ ...room, number, given: outline.map(place) }));
  if (!isPlaced(outlines, shades)) return { problem: 'misplaced' };
  if (asSolid) return blocksOf(outlines.map((room) => ({ ...room, points: room.given })), width, height);

  let lost = 0;
  const doors: Door[] = [];
  for (const { from, to, kind } of plan.doors) {
    const ends: Door['ends'] = [place(from), place(to)];
    const long = between(...ends);
    if (long < 1) {
      lost++;
      continue;
    }
    const middle: Point = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2];
    const twin = doors.find((door) => between(door.middle, middle) <= SAME_DOOR);
    if (twin) {
      // If in doubt the players are not told of it.
      if (kind === 'secret') twin.kind = kind;
      continue;
    }
    const along: Point = [(ends[1][0] - ends[0][0]) / long, (ends[1][1] - ends[0][1]) / long];
    doors.push({ kind, ends, middle, long, along, across: [-along[1], along[0]] });
  }
  // What stays where it was given because of a secret door would tell of that.
  const seen = doors.filter(({ kind }) => kind !== 'secret');
  const all = outlines.map((room): Room => ({ ...room, points: room.outdoors ? room.given : snapped(room.given, seen, grey) }));

  const floor = new Floor(width, height);
  floor.fill(all);
  join(floor, all, doors);
  // The wall stays solid at these, so that nobody walks into the rock.
  const outer = doors.filter((door) => leadsOut(floor, all, door)).length;
  const standing = seen.flatMap((door) => {
    const off = passage(floor, door);
    return off === null ? [] : [{ ...door, middle: [door.middle[0] + door.across[0] * off, door.middle[1] + door.across[1] * off] as Point }];
  });

  const lines = around(floor);
  const placed = standing.map(({ kind, middle, long, along: [ux, uy] }) => {
    const end = (way: 1 | -1): Point => endOf(lines, middle, [ux * way, uy * way], long / 2 + CELLS) ?? [middle[0] + (ux * way * long) / 2, middle[1] + (uy * way * long) / 2];
    return { kind: kind as 'door' | 'locked', c: [...end(-1), ...end(1)] as Line };
  });

  // The walls stay as they are. Only the check goes through the secret doors, and the ways that the map does not show.
  const others = placed.map(({ c }) => c);
  const opened = floor.copy();
  /** Gives nothing if there can be none, or only one that is narrower than `least`. */
  const openAt = (door: Door, least = 0): Secret[] => {
    const made = secretOf(floor, lines, others, door);
    if (!made || lengthOf(made.secret.door) < least) return [];
    others.push(made.secret.door, ...made.secret.add);
    const { left, right, top, bottom } = boxOf(made.way);
    for (let row = Math.floor(top); row < bottom; row++) for (let column = Math.floor(left); column < right; column++) if (isIn(made.way, column + 0.5, row + 0.5)) opened.put(column, row, 1);
    return [made.secret];
  };
  /** The walls when all of these are found. */
  const without = (hidden: Secret[]): Line[] => {
    const gaps = hidden.flatMap(({ open }) => open);
    return [...lines.flatMap((line) => withoutGaps(line, gaps, OFF_WALL) ?? [line]), ...hidden.flatMap(({ add }) => add)];
  };
  const secrets = doors.filter(({ kind }) => kind === 'secret').flatMap((door) => openAt(door));
  lost += doors.length - standing.length - secrets.length - outer;
  if (lost > CHECK.lostDoors * (standing.length + secrets.length + lost)) return { problem: 'doors' };

  const { parts: known } = explore(opened, all, without(secrets));
  const isScrap = all.map(({ outdoors, points }) => outdoors && areaOf(points) < SCRAP);
  const rooms = all.filter((_, i) => !isScrap[i] || all.some((_other, k) => !isScrap[k] && known[k] !== null && known[k] === known[i]));
  /** The part of each room, those that a way joins being one. A scrap has none. */
  const joined = all.map((room, i) => (rooms.includes(room) ? known[i]! : null));
  const ways: Built['ways'] = [];
  if (new Set(joined).size > 1) {
    for (const { door, rooms: [one, other] } of waysBetween(floor, all, joined, lines)) {
      const [to, from] = [joined[one]!, joined[other]!];
      const [made] = to === from ? [] : openAt(door, WAY.narrower * door.long);
      if (!made) continue;
      ways.push({ ...made, rooms: [rooms.indexOf(all[one]!), rooms.indexOf(all[other]!)] });
      for (const [i, part] of joined.entries()) if (part === from) joined[i] = to;
    }
  }
  const open = without([...secrets, ...ways]);
  if (open.length + placed.length + secrets.length + ways.length > MAP_LIMITS.walls) return { problem: 'too many' };
  const { parts, leaked } = explore(opened, rooms, open);
  const alone = parts.filter((part) => part === null || parts.filter((other) => other === part).length === 1).length;
  if (rooms.length >= ALONE.least && alone > ALONE.most * rooms.length) return { problem: 'cut off' };
  if (leaked > CHECK.leaked) return { problem: 'leaks' };

  const shut = secrets.length || ways.length ? explore(floor, rooms, lines).parts : parts;
  const squares = (c: Line) => c.map((value) => value / CELLS) as Line;
  const hidden = ({ open: gaps, add, door }: Secret): Secret => ({ open: gaps.map(squares), add: add.map(squares), door: squares(door) });
  return {
    lines: lines.map(squares),
    doors: placed.map(({ kind, c }) => ({ kind, c: squares(c) })),
    secrets: secrets.map(hidden),
    ways: ways.map((way) => ({ ...hidden(way), rooms: way.rooms })),
    rooms: rooms.map(({ label, outdoors, points }, i) => ({ label, outdoors, outline: points.map(inSquares), part: shut[i]! })),
    hides: plan.doors.some(({ kind }) => kind === 'secret'),
  };
}

/** The walls of a version that is shown, in its squares, which begin at its first line. The scene is made of these. */
export interface Carried {
  lines: Line[];
  doors: Built['doors'];
  /** For the service alone. */
  secrets: Secret[];
  /** As well, with the labels of the rooms that have one. Not there on those of an earlier version. */
  ways?: (Secret & { between: string[] })[];
  /** Those with a number or letter, each with a square to stand in. */
  rooms: { label: string; at: Square }[];
  /** Where to begin. Not there if that could be a place that players must find. */
  start?: Square;
  /** Its buildings are seen from the roof, and nobody can go into them. */
  solid?: true;
}

/** How a version lies on the one that the walls were made of. */
export interface Onto {
  /** How many of its squares one of the other is wide and high. */
  across: number;
  down: number;
  /** What was cut off, in its own squares. */
  left: number;
  top: number;
  /** Its size. The last square can be cut by the edge. */
  columns: number;
  rows: number;
}

/** The square to stand in, as far from the sides of a room as can be, and in none of the houses in it. */
function squareIn(outline: Point[], houses: Point[][], { columns, rows }: Onto): Square | undefined {
  const { left, right, top, bottom } = boxOf(outline);
  // The middle of no square may lie in a narrow passage: then any place in it will do.
  for (const step of [1, 0.25]) {
    let [best, where]: [number, Square | undefined] = [-1, undefined];
    for (let y = Math.max(0, Math.floor(top)) + step / 2; y < Math.min(rows, bottom); y += step) {
      for (let x = Math.max(0, Math.floor(left)) + step / 2; x < Math.min(columns, right); x += step) {
        if (!isIn(outline, x, y) || houses.some((house) => isIn(house, x, y))) continue;
        const far = Math.min(toOutline([x, y], outline), ...houses.map((house) => toOutline([x, y], house)));
        if (far > best) [best, where] = [far, { col: Math.floor(x), row: Math.floor(y) }];
      }
    }
    if (where) return where;
  }
  return undefined;
}

/**
 * Where to begin: out of doors if there is such a place, else in the largest room. Nowhere if secret doors hide
 * a part of the map, as nothing tells which part that is. Nor in a part that a way leads to which the map does not
 * show, unless most rooms are in it.
 */
function startOf(rooms: Built['rooms'], ways: Built['ways'], hides: boolean, seen: { room: Built['rooms'][number]; at: Square; area: number }[]): Square | undefined {
  if (hides && rooms.some(({ part }) => part === null || part !== rooms[0]!.part)) return undefined;
  const behind = new Set(ways.flatMap((way) => way.rooms.map((i) => rooms[i]!.part)));
  const sizes = new Map<number | null, number>();
  for (const { part } of rooms) if (part !== null) sizes.set(part, (sizes.get(part) ?? 0) + 1);
  const most = Math.max(...sizes.values());
  const largest = [...sizes].filter(([, size]) => size === most);
  if (largest.length === 1) behind.delete(largest[0]![0]);
  return seen
    .filter(({ room: { part } }) => part !== null && !behind.has(part))
    .sort((a, b) => Number(b.room.outdoors) - Number(a.room.outdoors) || b.area - a.area)[0]?.at;
}

export function carried({ lines, doors, secrets, ways, rooms, hides, solid }: Built, onto: Onto): Carried {
  // A thousandth of a square is less than a pixel. The same place stays the same.
  const round = (value: number) => Math.round(value * 1_000) / 1_000;
  const place = ([x, y]: Point): Point => [round(x * onto.across - onto.left), round(y * onto.down - onto.top)];
  const placed = ([a, b, c, d]: Line): Line => [...place([a, b]), ...place([c, d])];
  const line = (c: Line): Line[] => {
    const [x1, y1, x2, y2] = placed(c);
    const part = clipped({ x: x1, y: y1 }, { x: x2, y: y2 }, { x: 0, y: 0, width: onto.columns, height: onto.rows });
    const cut = part?.flatMap(({ x, y }) => [round(x), round(y)]) as Line | undefined;
    return cut && !same([cut[0], cut[1]], [cut[2], cut[3]]) ? [cut] : [];
  };
  const isWithin = ([x1, y1, x2, y2]: Line) => Math.min(x1, y1, x2, y2) >= 0 && Math.max(x1, x2) <= onto.columns && Math.max(y1, y2) <= onto.rows;
  /** One that the edge cuts leads nowhere. */
  const hidden = ({ open, add, door }: Secret): Secret[] => {
    const made = { open: open.map(placed), add: add.map(placed), door: placed(door) };
    return [...made.open, ...made.add, made.door].every(isWithin) ? [made] : [];
  };
  const labelOf = (room: Built['rooms'][number]) => room.label?.trim();
  const outlines = rooms.map(({ outline }) => outline.map(place));
  const houses = [...outlines.filter((_, i) => !rooms[i]!.outdoors), ...(solid ?? []).map((outline) => outline.map(place))];
  const seen = rooms.flatMap((room, i) => {
    const points = outlines[i]!;
    const at = squareIn(points, room.outdoors ? houses : [], onto);
    return at ? [{ room, at, area: areaOf(points) }] : [];
  });
  const start = startOf(rooms, ways, hides, seen);
  return {
    lines: lines.flatMap(line),
    doors: doors.flatMap(({ c, kind }) => line(c).map((part) => ({ c: part, kind }))),
    secrets: secrets.flatMap(hidden),
    ways: ways.flatMap((way) => hidden(way).map((made) => ({ ...made, between: way.rooms.flatMap((i) => labelOf(rooms[i]!) || []) }))),
    rooms: seen.flatMap(({ room, at }) => {
      const label = labelOf(room);
      return label ? [{ label, at }] : [];
    }),
    ...(start && { start }),
    ...(solid && { solid: true as const }),
  };
}
