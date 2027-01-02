/**
 * The places that the user marked on a map with regions and notes, which only the DM may know of. Checked against
 * Foundry 13.351 (`common/data/data.mjs`, `common/documents/{region,note}.mjs`, `client/data/region-shapes/shape.mjs`).
 */
import { type Square, htmlToText } from '@dungeon/shared';
import { z } from 'zod';
import type { Finding, LeftOut } from './findings';
import { type Floor, type RoomsOfMap, labelKey, roomFinder, squaresOf } from './rooms';

/** As it is stored. What its name says of rooms and ways is read each time, as the other maps may be prepared later. */
export interface PlaceOfMap {
  /** As the user wrote it. */
  name: string;
  /** Runs of squares, as a room has them. */
  squares: number[];
  /** What the page of a note says. */
  text?: string;
}
export type DrawnPlace = PlaceOfMap & { kind: 'region' | 'note' };

/** What the journal has for the notes of a scene, by their ids. */
export type NoteTexts = Record<string, { name?: string; text?: string }>;

/** The most characters of a name and of a text that the DM is given. */
const LONGEST = { name: 200, text: 1_000 };
/** The most places of a map, and the most characters of all their names and texts, as the DM is told of all at once. */
const MOST = { places: 100, characters: 12_000 };
/** What Foundry calls a region that nobody named, in English. */
const UNNAMED = /^Region(?: \(\d+\))?$/;

const cut = (text: string, most: number) => [...text].slice(0, most).join('').trim();
const nameOf = (text: string | null | undefined) => cut((text ?? '').replace(/[\s\p{Cc}]+/gu, ' ').replace(/\p{Cf}/gu, '').trim(), LONGEST.name);
/** Links of Foundry are there by their words. */
const textOf = (html: string | undefined) => cut(htmlToText(html ?? '').replace(/@\w+\[[^\]\n]*\](?:\{([^}\n]*)\})?/g, '$1').replace(/[^\P{Cc}\n]/gu, ' ').trim(), LONGEST.text);

const hole = z.boolean().default(false);
const turned = z.number().default(0);
const shapeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rectangle'), hole, x: z.number(), y: z.number(), width: z.number(), height: z.number(), rotation: turned }),
  z.object({ type: z.literal('circle'), hole, x: z.number(), y: z.number(), radius: z.number() }),
  z.object({ type: z.literal('ellipse'), hole, x: z.number(), y: z.number(), radiusX: z.number(), radiusY: z.number(), rotation: turned }),
  z.object({ type: z.literal('polygon'), hole, points: z.array(z.number()).min(6) }),
]);
const regionSchema = z.object({ name: z.string(), shapes: z.array(shapeSchema) });
const noteSchema = z.object({ _id: z.string().nullish(), x: z.number(), y: z.number(), text: z.string().nullish() });

type Point = readonly [number, number];
/** The corners of a round shape. */
const ROUND = 64;
function outlineOf(shape: z.infer<typeof shapeSchema>): Point[] {
  if (shape.type === 'polygon') return Array.from({ length: Math.floor(shape.points.length / 2) }, (_, i) => [shape.points[2 * i]!, shape.points[2 * i + 1]!] as const);
  // A rectangle has its place by its corner, and is turned about its middle like the others.
  const isBox = shape.type === 'rectangle';
  const [halfX, halfY] = isBox ? [shape.width / 2, shape.height / 2] : shape.type === 'circle' ? [shape.radius, shape.radius] : [shape.radiusX, shape.radiusY];
  const [x, y] = isBox ? [shape.x + halfX, shape.y + halfY] : [shape.x, shape.y];
  const turn = (('rotation' in shape ? shape.rotation : 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const corners: Point[] = isBox ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : Array.from({ length: ROUND }, (_, i) => [Math.cos((2 * Math.PI * i) / ROUND), Math.sin((2 * Math.PI * i) / ROUND)] as const);
  return corners.map(([over, down]) => [x + over * halfX * cos - down * halfY * sin, y + over * halfX * sin + down * halfY * cos]);
}

/** One that lies on the edge at the right or below is outside, so that two places side by side share no square. */
function isInside(outline: readonly Point[], x: number, y: number): boolean {
  let inside = false;
  outline.forEach(([x1, y1], i) => {
    const [x2, y2] = outline.at(i - 1)!;
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  });
  return inside;
}

/** Squares, counted by row and then by column, as the runs in which they are stored. */
export function runsFrom(squares: Iterable<number>): number[] {
  const runs: number[] = [];
  for (const at of [...new Set(squares)].sort((a, b) => a - b)) {
    if (runs.length && runs.at(-2)! + runs.at(-1)! === at) runs[runs.length - 1]!++;
    else runs.push(at, 1);
  }
  return runs;
}

interface Size {
  columns: number;
  rows: number;
  /** In pixels. */
  gridSize: number;
}

/** The squares along a shape that is on no middle: in each row, or in each column if it is wider than high, the one that it covers most. One that is in no row by half is small, and has one square. */
function squaresAlong(outline: readonly Point[], { columns, rows, gridSize }: Size): number[] {
  const long = (axis: 0 | 1) => Math.max(...outline.map((point) => point[axis])) - Math.min(...outline.map((point) => point[axis]));
  const isWide = long(0) > long(1);
  const [lines, across] = isWide ? [columns, rows] : [rows, columns];
  const points = outline.map(([x, y]) => (isWide ? [y / gridSize, x / gridSize] : [x / gridSize, y / gridSize]) as Point);
  const [first, last] = [Math.max(0, Math.min(...points.map(([, y]) => y))), Math.min(lines, Math.max(...points.map(([, y]) => y)))];
  const found: { at: number; covered: number; length: number }[] = [];
  const SLICES = 20;
  for (let line = Math.floor(first); line < last; line++) {
    const covered = new Map<number, number>();
    const [from, to] = [Math.max(first, line), Math.min(last, line + 1)];
    for (let slice = 0; slice < SLICES; slice++) {
      const y = from + ((slice + 0.5) * (to - from)) / SLICES;
      const crossed = points.flatMap(([x1, y1], i) => {
        const [x2, y2] = points.at(i - 1)!;
        return y1 > y !== y2 > y ? [((x2 - x1) * (y - y1)) / (y2 - y1) + x1] : [];
      }).sort((one, other) => one - other);
      for (let i = 0; i + 1 < crossed.length; i += 2) {
        const [start, end] = [Math.max(0, crossed[i]!), Math.min(across, crossed[i + 1]!)];
        for (let side = Math.floor(start); side < end; side++) covered.set(side, (covered.get(side) ?? 0) + (Math.min(end, side + 1) - Math.max(start, side)) * (to - from));
      }
    }
    const [best] = [...covered].sort(([, one], [, other]) => other - one);
    if (best) found.push({ at: isWide ? best[0] * columns + line : line * columns + best[0], covered: best[1], length: to - from });
  }
  const whole = found.filter(({ length }) => length >= 0.5);
  return (whole.length ? whole : found.sort((one, other) => other.covered - one.covered).slice(0, 1)).map(({ at }) => at);
}

/** The squares whose middle is in it. A shape that is on no middle has those that it covers most. None if it lies outside of the map. */
function squaresIn(shapes: readonly { outline: Point[]; hole: boolean }[], size: Size): number[] {
  const { columns, rows, gridSize } = size;
  const inside = new Set<number>();
  const all: number[] = [];
  // In their order, as Foundry has it: what is drawn after a hole fills it again.
  for (const { outline, hole: isHole } of shapes) {
    const [x, y] = [outline.map(([at]) => at / gridSize), outline.map(([, at]) => at / gridSize)];
    const own: number[] = [];
    for (let row = Math.max(0, Math.floor(Math.min(...y))); row < Math.min(rows, Math.max(...y)); row++) {
      for (let col = Math.max(0, Math.floor(Math.min(...x))); col < Math.min(columns, Math.max(...x)); col++) {
        if (isInside(outline, (col + 0.5) * gridSize, (row + 0.5) * gridSize)) own.push(row * columns + col);
      }
    }
    if (isHole) for (const at of own) inside.delete(at);
    else {
      if (!own.length) own.push(...squaresAlong(outline, size));
      for (const at of own) inside.add(at);
      all.push(...own);
    }
  }
  // Of one with a hole there may be too little left to be on a middle.
  return inside.size ? [...inside] : all;
}

/** The names go before the texts. */
function fewEnough(places: readonly DrawnPlace[]): { places: DrawnPlace[]; findings: Finding[] } {
  let left = MOST.characters;
  const fits = (text: string) => {
    if (text.length > left) return false;
    left -= text.length;
    return true;
  };
  const named = places.slice(0, MOST.places).filter(({ name }) => fits(name));
  let texts = 0;
  const kept = named.map(({ text, ...place }): DrawnPlace => {
    if (text === undefined || fits(text)) return { ...place, ...(text !== undefined && { text }) };
    texts++;
    return place;
  });
  const lost = places.length - kept.length;
  return { places: kept, findings: lost || texts ? [{ kind: 'too much marked', places: lost, texts }] : [] };
}

/** `left` and `top` are where the picture begins in the scene. */
export function placesIn({ regions, notes }: { regions: readonly unknown[]; notes: readonly unknown[] }, texts: NoteTexts, { left, top, ...size }: Size & { left: number; top: number }): { places: DrawnPlace[]; findings: Finding[] } {
  const places: DrawnPlace[] = [];
  const nothing = (): LeftOut => ({ nameless: 0, outside: 0, odd: 0 });
  const out = { regions: nothing(), notes: nothing() };
  for (const given of regions) {
    const { data } = regionSchema.safeParse(given);
    const name = nameOf(data?.name);
    if (!data?.shapes.some((shape) => !shape.hole)) out.regions.odd++;
    else if (!name || UNNAMED.test(name)) out.regions.nameless++;
    else {
      const squares = squaresIn(data.shapes.map((shape) => ({ hole: shape.hole, outline: outlineOf(shape).map(([x, y]) => [x - left, y - top] as const) })), size);
      if (squares.length) places.push({ kind: 'region', name, squares: runsFrom(squares) });
      else out.regions.outside++;
    }
  }
  for (const given of notes) {
    const { data } = noteSchema.safeParse(given);
    const written = data?._id ? texts[data._id] : undefined;
    const name = nameOf(data?.text) || nameOf(written?.name);
    const [col, row] = data ? [Math.floor((data.x - left) / size.gridSize), Math.floor((data.y - top) / size.gridSize)] : [-1, -1];
    const text = textOf(written?.text);
    if (!data) out.notes.odd++;
    else if (!name) out.notes.nameless++;
    else if (col < 0 || row < 0 || col >= size.columns || row >= size.rows) out.notes.outside++;
    else places.push({ kind: 'note', name, ...(text && { text }), squares: [row * size.columns + col, 1] });
  }
  const isAll = [out.regions, out.notes].every((each) => Object.values(each).every((count) => count === 0));
  const few = fewEnough(places);
  return { places: few.places, findings: [...(isAll ? [] : [{ kind: 'places left out', ...out } as const]), ...few.findings] };
}

/** How the book writes the number of a room. Other words are only a label where a map has them as one. */
const NUMBER = /^(?:[a-z]{1,2}\d{1,3}[a-z]?|\d{1,3}[a-z]?)$/;

/** What the name of a place says: the room at its front, the one at its end to which it leads, and what stands between. `several` if it names more rooms than one at its end. `here` are the labels of its map, and `elsewhere` those of others. */
export function readName(name: string, here: readonly string[], elsewhere: readonly string[] = []): { room?: string; rest: string; to?: string; several?: true } {
  const key = name.toLowerCase();
  const isAtFront = (label: string) => key.startsWith(labelKey(label)) && !/^[\p{L}\p{N}]/u.test(key.slice(labelKey(label).length));
  const room = here.filter(isAtFront).sort((a, b) => b.length - a.length)[0];
  // The longest first, as a label may have such a word itself.
  const ends = [...name.matchAll(/(?<![\p{L}\p{N}])to\s+/giu)].map(({ index, 0: { length } }) => name.slice(index + length)).filter((end) => labelKey(end));
  const labels = [...here, ...elsewhere];
  const labelled = (end: string) => labels.find((label) => labelKey(label) === labelKey(end));
  const numbered = (end: string) => (NUMBER.test(labelKey(end)) ? labelKey(end).toUpperCase() : undefined);
  /** As it is, and without what one says around a label: "the room 2C (above)". */
  const plain = (end: string) => end.replace(/\s*\([^()]*\)\s*$/, '').replace(/^the\s+/i, '').replace(/^(?:rooms?|areas?)\s+(?=\S)/i, '');
  const last = ends.at(-1);
  const to = ends.map(labelled).find((label) => label !== undefined) ?? ends.map((end) => labelled(plain(end))).find((label) => label !== undefined) ?? (last === undefined ? undefined : numbered(plain(last)));
  const parts = to === undefined && last !== undefined ? plain(last).split(/\s*(?:,|&|\/|\+|\s(?:and|or)\s)\s*/i).filter(Boolean) : [];
  const several = parts.length > 1 && parts.every((part) => (labelled(part) ?? numbered(part)) !== undefined);
  const rest = room === undefined ? name : name.slice(labelKey(room).length).replace(/^[\s.:)–—-]+/, '');
  return { ...(room !== undefined && { room }), rest, ...(to !== undefined && { to }), ...(several && { several }) };
}

const far = (a: Square, b: Square) => Math.hypot(a.col - b.col, a.row - b.row);
const nearest = (squares: readonly Square[], from: (square: Square) => number): Square | undefined =>
  squares.reduce<{ square: Square; away: number } | undefined>((best, square) => {
    const away = from(square);
    return best && best.away <= away ? best : { square, away };
  }, undefined)?.square;

/** That of some squares which is nearest to their middle, or of `among` which is nearest to it. */
export function middleOf(squares: readonly Square[], among: readonly Square[] = squares): Square | undefined {
  const sum = (field: 'col' | 'row') => squares.reduce((all, square) => all + square[field], 0) / squares.length;
  const middle = { col: sum('col'), row: sum('row') };
  return nearest(among, (square) => far(square, middle));
}

/** A square to stand on in a room, in the place if that has one of it, and else the one nearest to the place. */
export function beside(squares: readonly Square[], room: readonly Square[]): Square | undefined {
  const isIn = new Set(room.map(({ col, row }) => `${col} ${row}`));
  const inside = squares.filter(({ col, row }) => isIn.has(`${col} ${row}`));
  return inside.length ? middleOf(squares, inside) : nearest(room, (square) => squares.reduce((least, other) => Math.min(least, far(square, other)), Infinity));
}

/** The room in which most of some squares lie. */
export function roomAround(labelAt: (square: Square) => string | undefined, squares: readonly Square[]): string | undefined {
  const counts = new Map<string, number>();
  for (const square of squares) {
    const label = labelAt(square);
    if (label !== undefined) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0];
}

/** So many squares a party needs, and so many steps it may have to the door, to arrive before a house. */
const PARTY = 4;
const STEPS = 6;

/**
 * Where the party arrives by the regions, if no label says it: on a square of the region, if that is in the building or in
 * a yard with a label. Before the house it is there too, if a party has room and a door is near. Of a smaller one outside it is
 * behind the door that it touches, and never behind a wall or a secret door.
 */
export function startOf(map: RoomsOfMap, places: readonly DrawnPlace[], { kinds, areas, doors, next }: Floor): { start?: Square; findings: Finding[] } {
  if (map.start) return { findings: [] };
  const labels = map.rooms.map(({ label }) => label);
  const named = places.filter(({ kind }) => kind === 'region').map((place) => ({ place, name: readName(place.name, labels) }));
  const ways = [/^start$/i, /^main entrance$/i, /(?<![\p{L}\p{N}])entrance(?![\p{L}\p{N}])/iu].map((word) => named.filter(({ place, name }) => word.test(place.name) || word.test(name.rest)));
  const [chosen, another] = ways.find((found) => found.length) ?? [];
  if (!chosen) return { findings: [] };
  if (another) return { findings: [{ kind: 'begins' }] };

  const begins = { kind: 'begins', region: chosen.place.name } as const;
  const squareAt = (at: number): Square => ({ col: at % map.columns, row: Math.floor(at / map.columns) });
  const squares = squaresOf(map, chosen.place);
  const ats = squares.map(({ col, row }) => row * map.columns + col);
  for (const kind of ['joined', 'shut'] as const) {
    const byArea = new Map<number, Square[]>();
    for (const at of ats) if (kinds[at] === kind) byArea.set(areas[at]!, [...(byArea.get(areas[at]!) ?? []), squareAt(at)]);
    const [most] = [...byArea.values()].sort((a, b) => b.length - a.length);
    const start = most && middleOf(squares, most);
    if (start) return { start, findings: [begins] };
  }
  const before = ats.filter((at) => kinds[at] === 'outside');
  const reached = new Set(before);
  for (let step = 0, edge = before; step < STEPS; step++) {
    edge = edge.flatMap(next).filter((at) => !reached.has(at) && reached.add(at));
  }
  if (before.length >= PARTY && doors.some(([one, other]) => (reached.has(one) && kinds[other] === 'joined') || (reached.has(other) && kinds[one] === 'joined'))) {
    const start = middleOf(squares, before.map(squareAt));
    if (start) return { start, findings: [begins] };
  }

  const near = new Set([...ats, ...ats.flatMap(next)]);
  const behind = doors.flatMap(([one, other]) => [[one, other], [other, one]] as const).flatMap(([here, there]) => (near.has(here) && kinds[there] === 'joined' ? [squareAt(there)] : []));
  const labelAt = roomFinder(map);
  const own = behind.filter((square) => chosen.name.room !== undefined && labelAt(square) === chosen.name.room);
  const start = behind.length ? middleOf(squares, own.length ? own : behind) : undefined;
  return start ? { start, findings: [{ ...begins, put: 'beside' }] } : { findings: [{ ...begins, put: 'nowhere' }] };
}
