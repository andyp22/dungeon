/**
 * Puts the rooms of a description on a grid. Rooms are placed outwards from the entrance and joined
 * by passages; what is left over is rock. Everything is in whole squares.
 */
import { type Random, randomFrom } from './random';
import { DUNGEON_LIMITS, type Content, type Dungeon, type Link, type Room } from './spec';

/** The description cannot be laid out. The message says what to change. */
export class LayoutProblem extends Error {}

export interface Square {
  col: number;
  row: number;
}

/** A straight line along the grid, in squares from the top left corner, with x1 <= x2 and y1 <= y2. */
export interface Segment {
  c: [number, number, number, number];
  kind: 'wall' | 'door' | 'locked' | 'secret';
}

export interface PlacedRoom {
  key: string;
  shape: Room['shape'];
  light: Room['light'];
  col: number;
  row: number;
  width: number;
  height: number;
  squares: Square[];
}

export type PropKind = 'pillar' | 'rubble' | 'water' | 'stairs' | 'table' | 'altar' | 'chest' | 'crate';

export interface Prop {
  kind: PropKind;
  room: string;
  col: number;
  row: number;
  width: number;
  height: number;
}

/** A torch on the side of a square. */
export interface Torch extends Square {
  room: string;
  side: 'n' | 'e' | 's' | 'w';
}

export interface Layout {
  columns: number;
  rows: number;
  /** In the order of the description. */
  rooms: PlacedRoom[];
  /** By the number of the link. Rooms that share a wall have none. */
  corridors: { link: number; squares: Square[] }[];
  /** Every door, each a part of `walls` too. */
  doors: (Segment & { link: number })[];
  walls: Segment[];
  props: Prop[];
  torches: Torch[];
  /** A free square of the entrance room. */
  start: Square;
}

/** Raised when the same description and seed come to give another layout. */
export const GENERATOR = 1;
const ATTEMPTS = 300;
const PLACINGS = 60;
/** Rock kept around everything, inside the edge of the map. */
const MARGIN = 1;

const SIDES = { small: [3, 4], medium: [5, 6], large: [7, 9], huge: [10, 12] } as const;

const NEIGHBOURS = [[0, -1, 'n'], [1, 0, 'e'], [0, 1, 's'], [-1, 0, 'w']] as const;
const key = ({ col, row }: Square) => `${col},${row}`;
const beside = ({ col, row }: Square): Square[] => NEIGHBOURS.map(([x, y]) => ({ col: col + x, row: row + y }));

/** The squares of a room whose top left corner is at 0,0. */
function shapeOf(room: Room, random: Random): { width: number; height: number; squares: Square[] } {
  const [least, most] = SIDES[room.size];
  const round = room.shape === 'round';
  // A circle of three squares is a square.
  const width = Math.max(round ? 5 : 0, random.int(least, most));
  const height = round ? width : random.int(least, most);
  const squares: Square[] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const [x, y] = [(col + 0.5) / width - 0.5, (row + 0.5) / height - 0.5];
      if (!round || x * x + y * y <= 0.265) squares.push({ col, row });
    }
  }
  return { width, height, squares };
}

interface Body {
  width: number;
  height: number;
  squares: Square[];
  col: number;
  row: number;
}

/** What is on the grid so far: which square belongs to which room or passage. */
class Ground {
  /** The most squares across that everything may take up, without the margin. */
  constructor(private readonly most: number) {}

  readonly owner = new Map<string, string>();
  private bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };

  take(squares: readonly Square[], by: string) {
    for (const square of squares) this.owner.set(key(square), by);
    this.bounds = this.boundsWith(squares);
  }

  private boundsWith(squares: readonly Square[]) {
    const { ...bounds } = this.bounds;
    for (const { col, row } of squares) {
      bounds.left = Math.min(bounds.left, col);
      bounds.top = Math.min(bounds.top, row);
      bounds.right = Math.max(bounds.right, col);
      bounds.bottom = Math.max(bounds.bottom, row);
    }
    return bounds;
  }

  fits(squares: readonly Square[]) {
    const { left, top, right, bottom } = this.boundsWith(squares);
    return right - left < this.most && bottom - top < this.most;
  }

  /** Free, with rock on all eight sides of it, except towards those in `near`. */
  clear({ col, row }: Square, near: readonly string[] = []) {
    if (this.owner.has(key({ col, row }))) return false;
    for (let y = -1; y <= 1; y++) {
      for (let x = -1; x <= 1; x++) {
        const other = this.owner.get(key({ col: col + x, row: row + y }));
        if (other !== undefined && !near.includes(other)) return false;
      }
    }
    return true;
  }

  get edges() {
    return this.bounds;
  }
}

/** A door, or an opening, between two squares that are side by side. */
interface Passage {
  link: number;
  between: [Square, Square];
  kind: Link['kind'];
}

interface Attempt {
  rooms: Body[];
  corridors: Layout['corridors'];
  passages: Passage[];
  ground: Ground;
}

const roomId = (index: number) => `r${index}`;
const at = (body: Body, squares = body.squares): Square[] => squares.map(({ col, row }) => ({ col: col + body.col, row: row + body.row }));

interface Placing {
  parent: number;
  child: number;
  shape: ReturnType<typeof shapeOf>;
  link: Link;
  number: number;
  parentIsFrom: boolean;
}

/** Puts `child` out from one side of `parent`, straight across `gap` squares of passage. */
function placeBeside(attempt: Attempt, { parent, child, shape, link, number, parentIsFrom }: Placing, random: Random): boolean {
  const from = attempt.rooms[parent] as Body;
  const [dx, dy] = random.pick(NEIGHBOURS);
  // Turned so that `out` grows towards the side chosen, and `lane` runs along it.
  const lane = (square: Square) => (dx === 0 ? square.col : square.row);
  const out = (square: Square) => (square.col * dx) + (square.row * dy);
  const farthest = (squares: Square[], inLane: number, sign: 1 | -1) =>
    squares.filter((square) => lane(square) === inLane).sort((a, b) => sign * (out(b) - out(a)))[0];

  const parentSquares = at(from);
  const exit = farthest(parentSquares, random.pick([...new Set(parentSquares.map(lane))]), 1) as Square;
  const entryOf = farthest(shape.squares, random.pick([...new Set(shape.squares.map(lane))]), -1) as Square;
  const gap = link.kind === 'secret' ? 0 : random.int(1, 4);
  const entry = { col: exit.col + dx * (gap + 1), row: exit.row + dy * (gap + 1) };
  const body: Body = { ...shape, col: entry.col - entryOf.col, row: entry.row - entryOf.row };
  const squares = at(body);
  const corridor = Array.from({ length: gap }, (_, i) => ({ col: exit.col + dx * (i + 1), row: exit.row + dy * (i + 1) }));

  const { ground } = attempt;
  const [parentId, childId] = [roomId(parent), roomId(child)];
  // A secret door without a passage is in the one wall that both rooms have.
  const touching = gap === 0 ? [parentId] : [];
  if (!ground.fits([...squares, ...corridor]) || !squares.every((square) => ground.clear(square, touching))) return false;
  const fine = corridor.every((square, i) => ground.clear(square, i <= 1 ? [parentId] : []));
  // The passage must not run along the new room either, which is not on the ground yet.
  const inChild = new Set(squares.map(key));
  if (!fine || corridor.some((square, i) => beside(square).some((other) => inChild.has(key(other)) && i !== gap - 1))) return false;

  attempt.rooms[child] = body;
  ground.take(squares, childId);
  if (gap === 0) {
    attempt.passages.push({ link: number, between: [exit, entry], kind: 'secret' });
    return true;
  }
  ground.take(corridor, `c${number}`);
  attempt.corridors.push({ link: number, squares: corridor });
  const ends: [Square, Square][] = [[exit, corridor[0] as Square], [corridor[gap - 1] as Square, entry]];
  pass(attempt, number, link, ends, parentIsFrom);
  return true;
}

/**
 * The two ends of a passage, the first at the room it starts from. A door or a lock is at the room
 * given as `from`; a secret passage has a secret door at both ends; the rest is open.
 */
function pass(attempt: Attempt, number: number, link: Link, ends: [Square, Square][], startsAtFrom: boolean) {
  ends.forEach((between, end) => {
    const atFrom = (end === 0) === startsAtFrom;
    const kind = link.kind === 'secret' || atFrom ? link.kind : 'open';
    attempt.passages.push({ link: number, between, kind });
  });
}

/** Finds a way through the rock between two rooms that are placed already. */
function dig(attempt: Attempt, link: Link, number: number, from: number, to: number, random: Random): boolean {
  const { ground } = attempt;
  const [fromId, toId] = [roomId(from), roomId(to)];
  const { left, top, right, bottom } = ground.edges;
  const spare = 3;
  const inside = (square: Square) =>
    square.col >= left - spare && square.col <= right + spare && square.row >= top - spare && square.row <= bottom + spare && ground.fits([square]);
  const touches = (square: Square, id: string) => beside(square).find((other) => ground.owner.get(key(other)) === id);

  const queue: Square[][] = [];
  const seen = new Set<string>();
  for (const square of random.shuffle(at(attempt.rooms[from] as Body).flatMap(beside))) {
    if (!seen.has(key(square)) && inside(square) && ground.clear(square, [fromId, toId])) queue.push([square]);
    seen.add(key(square));
  }
  for (let i = 0; i < queue.length; i++) {
    const way = queue[i] as Square[];
    const last = way[way.length - 1] as Square;
    const end = touches(last, toId);
    // Each square fitting alone does not make the whole way fit: it can go out at two sides.
    if (end && ground.fits(way)) {
      ground.take(way, `c${number}`);
      attempt.corridors.push({ link: number, squares: way });
      const start = touches(way[0] as Square, fromId) as Square;
      pass(attempt, number, link, [[start, way[0] as Square], [last, end]], true);
      return true;
    }
    for (const next of random.shuffle(beside(last))) {
      // Past its first square a passage keeps rock between itself and the room it left.
      const near = way.length === 1 ? [fromId, toId] : [toId];
      if (seen.has(key(next)) || !inside(next) || !ground.clear(next, near)) continue;
      seen.add(key(next));
      queue.push([...way, next]);
    }
  }
  return false;
}

/** One try at placing everything. */
function attemptAt(spec: Dungeon, random: Random, limit: number): Attempt | undefined {
  const index = new Map(spec.rooms.map((room, i) => [room.key, i]));
  const shapes = spec.rooms.map((room) => shapeOf(room, random));
  const attempt: Attempt = { rooms: [], corridors: [], passages: [], ground: new Ground(limit - 2 * MARGIN) };
  const first = index.get(spec.entrance) as number;
  attempt.rooms[first] = { ...(shapes[first] as ReturnType<typeof shapeOf>), col: 0, row: 0 };
  attempt.ground.take(at(attempt.rooms[first]), roomId(first));

  const links = spec.links.map((link, number) => ({ link, number, from: index.get(link.from) as number, to: index.get(link.to) as number }));
  const loops: typeof links = [];
  const queue = [first];
  const done = new Set<number>();
  for (let i = 0; i < queue.length; i++) {
    const parent = queue[i] as number;
    for (const { link, number, from, to } of links) {
      if (done.has(number) || (from !== parent && to !== parent)) continue;
      done.add(number);
      const child = from === parent ? to : from;
      if (queue.includes(child)) {
        loops.push({ link, number, from, to });
        continue;
      }
      let placed = false;
      for (let tries = 0; !placed && tries < PLACINGS; tries++) {
        placed = placeBeside(attempt, { parent, child, shape: shapes[child] as ReturnType<typeof shapeOf>, link, number, parentIsFrom: from === parent }, random);
      }
      if (!placed) return undefined;
      queue.push(child);
    }
  }
  return loops.every(({ link, number, from, to }) => dig(attempt, link, number, from, to, random)) ? attempt : undefined;
}

/** Joins unit edges that go on in a straight line into one. */
function merged(edges: Segment[]): Segment[] {
  const walls: Segment[] = [];
  const upright = ({ c: [x1, , x2] }: Segment) => x1 === x2;
  for (const vertical of [true, false]) {
    const line = edges.filter((edge) => upright(edge) === vertical)
      .sort(({ c: a }, { c: b }) => (vertical ? a[0] - b[0] || a[1] - b[1] : a[1] - b[1] || a[0] - b[0]));
    let open: Segment | undefined;
    for (const edge of line) {
      const [x1, y1, x2, y2] = edge.c;
      if (open && open.kind === 'wall' && edge.kind === 'wall' && open.c[2] === x1 && open.c[3] === y1) {
        open.c = [open.c[0], open.c[1], x2, y2];
      } else {
        open = { kind: edge.kind, c: [x1, y1, x2, y2] };
        walls.push(open);
      }
    }
  }
  return walls;
}

/** The line between two squares that are side by side. */
const between = (a: Square, b: Square): Segment['c'] =>
  a.row === b.row
    ? [Math.max(a.col, b.col), a.row, Math.max(a.col, b.col), a.row + 1]
    : [a.col, Math.max(a.row, b.row), a.col + 1, Math.max(a.row, b.row)];

export const PROP_OF: Record<Content, PropKind> = {
  pillars: 'pillar', rubble: 'rubble', water: 'water', stairs: 'stairs', table: 'table', altar: 'altar', chest: 'chest', crates: 'crate',
};
/** What has one place in a room comes first, and what is strewn about takes what is left. */
const ORDER: readonly Content[] = ['altar', 'table', 'water', 'pillars', 'stairs', 'chest', 'crates', 'rubble'];

/** The things of one room. None is on a square by a door or a passage. */
function furnish(room: PlacedRoom, contents: readonly Content[], openings: ReadonlySet<string>, random: Random): Prop[] {
  const floor = new Set(room.squares.map(key));
  const taken = new Set(openings);
  const free = (square: Square) => floor.has(key(square)) && !taken.has(key(square));
  const wallSides = (square: Square) => beside(square).filter((other) => !floor.has(key(other))).length;
  const middle = { col: room.col + (room.width - 1) / 2, row: room.row + (room.height - 1) / 2 };
  const fromMiddle = ({ col, row }: Square) => Math.hypot(col - middle.col, row - middle.row);
  const props: Prop[] = [];
  const put = (kind: PropKind, square: Square, width = 1, height = 1) => {
    const covered = Array.from({ length: width * height }, (_, i) => ({ col: square.col + (i % width), row: square.row + Math.floor(i / width) }));
    // One square stays for whoever stands in the room.
    const left = room.squares.length - props.reduce((sum, prop) => sum + prop.width * prop.height, 0);
    if (!covered.every(free) || covered.length >= left) return false;
    for (const each of covered) taken.add(key(each));
    props.push({ kind, room: room.key, ...square, width, height });
    return true;
  };
  /** Squares against a wall first, corners before the rest. */
  const byWall = () => random.shuffle(room.squares.filter((square) => free(square) && wallSides(square) > 0)).sort((a, b) => wallSides(b) - wallSides(a));
  const middleMost = () => room.squares.filter(free).sort((a, b) => fromMiddle(a) - fromMiddle(b));
  const area = room.squares.length;

  for (const content of ORDER.filter((each) => contents.includes(each))) {
    const kind = PROP_OF[content];
    if (content === 'pillars') {
      const places = room.squares.filter((square) => {
        const [x, y] = [square.col - room.col, square.row - room.row];
        const [across, down] = [Math.min(x, room.width - 1 - x), Math.min(y, room.height - 1 - y)];
        const clearOfWalls = beside(square).every((other) => floor.has(key(other)));
        // Where a row would meet its mirror image in the middle, an aisle is left instead.
        const apart = (inset: number, side: number) => inset % 2 === 1 && side - 1 - 2 * inset !== 1;
        return clearOfWalls && apart(across, room.width) && apart(down, room.height);
      });
      for (const square of places) put(kind, square);
      // Where the rows find no place, as in some round rooms, four stand as far out as they can.
      for (let inset = 1; !places.length && inset < Math.min(room.width, room.height) / 2; inset++) {
        if (room.width - 1 - 2 * inset < 2 || room.height - 1 - 2 * inset < 2) break;
        const corners = [inset, room.width - 1 - inset].flatMap((x) => [inset, room.height - 1 - inset].map((y) => ({ col: room.col + x, row: room.row + y })));
        const clear = (square: Square) => free(square) && beside(square).every((other) => floor.has(key(other)));
        if (!corners.every(clear)) continue;
        for (const square of corners) put(kind, square);
        break;
      }
    } else if (content === 'table') {
      const along = room.width >= room.height;
      const long = Math.max(room.width, room.height) >= 7 ? 3 : 2;
      middleMost().some((square) =>
        put(kind, { col: square.col - (along ? Math.floor(long / 2) : 0), row: square.row - (along ? 0 : Math.floor(long / 2)) }, along ? long : 1, along ? 1 : long));
    } else if (content === 'altar') {
      middleMost().some((square) => put(kind, square, 2, 1) || put(kind, square));
    } else if (content === 'stairs' || content === 'chest') {
      byWall().some((square) => put(kind, square));
    } else if (content === 'water') {
      const pool: Square[] = [random.pick(middleMost())].filter(Boolean);
      const size = Math.max(2, Math.floor(area / 4));
      while (pool.length && pool.length < size) {
        const next = pool.flatMap(beside).filter((square) => free(square) && !pool.some((other) => key(other) === key(square)));
        if (!next.length) break;
        // Of those, one with the most of the pool around it and nearest its middle, so that it stays together.
        const wet = (square: Square) => beside(square).filter((other) => pool.some((each) => key(each) === key(other))).length;
        const mean = (of: (square: Square) => number) => pool.reduce((sum, square) => sum + of(square), 0) / pool.length;
        const [col, row] = [mean((square) => square.col), mean((square) => square.row)];
        const worth = (square: Square) => 10 * wet(square) - Math.hypot(square.col - col, square.row - row);
        const best = Math.max(...next.map(worth));
        pool.push(random.pick(next.filter((square) => worth(square) > best - 0.01)));
      }
      for (const square of pool) put(kind, square);
    } else {
      const most = Math.max(1, Math.floor(area / (content === 'crates' ? 8 : 6)));
      const places = content === 'crates' ? byWall() : random.shuffle(room.squares.filter(free));
      for (const square of places.slice(0, most)) put(kind, square);
    }
  }
  return props;
}

function torchesOf(room: PlacedRoom, walls: ReadonlySet<string>, taken: ReadonlySet<string>, random: Random): Torch[] {
  if (room.light !== 'torches') return [];
  const onWalls = (squares: readonly Square[]) => squares.flatMap((square) =>
    NEIGHBOURS.filter(([x, y]) => walls.has(between(square, { col: square.col + x, row: square.row + y }).join()))
      .map(([, , side]) => ({ ...square, side, room: room.key })));
  // Not over a thing, unless things are all along the walls: a room that is to be lit is never left dark.
  const clear = onWalls(room.squares.filter((square) => !taken.has(key(square))));
  const places = clear.length ? clear : onWalls(room.squares);
  const wanted = Math.max(2, Math.min(6, Math.round(room.squares.length / 16)));
  const chosen: Torch[] = [];
  const apart = (torch: Torch) => Math.min(Infinity, ...chosen.map((other) => Math.hypot(torch.col - other.col, torch.row - other.row)));
  const left = random.shuffle(places);
  // Each as far from those there are as it can be.
  while (chosen.length < wanted && left.length) {
    left.sort((a, b) => apart(b) - apart(a));
    chosen.push(left.shift() as Torch);
  }
  return chosen;
}

/** Turns what was placed into a map: moved to start at the margin, with walls, things and torches. */
function finish(spec: Dungeon, attempt: Attempt, random: Random): Layout {
  const { left, top, right, bottom } = attempt.ground.edges;
  const moved = <Each extends Square>(square: Each): Each => ({ ...square, col: square.col - left + MARGIN, row: square.row - top + MARGIN });

  const rooms: PlacedRoom[] = spec.rooms.map(({ key: name, shape, light }, i) => {
    const body = attempt.rooms[i] as Body;
    return { key: name, shape, light, ...moved({ col: body.col, row: body.row }), width: body.width, height: body.height, squares: at(body).map(moved) };
  });
  const corridors = attempt.corridors.map(({ link, squares }) => ({ link, squares: squares.map(moved) }));
  const passages = attempt.passages.map((passage) => ({ ...passage, between: [moved(passage.between[0]), moved(passage.between[1])] as const }));

  const area = new Map<string, string>();
  rooms.forEach((room, i) => room.squares.forEach((square) => area.set(key(square), roomId(i))));
  for (const { link, squares } of corridors) for (const square of squares) area.set(key(square), `c${link}`);

  const passageAt = new Map(passages.map((passage) => [between(...(passage.between as [Square, Square])).join(), passage]));
  const unit = new Map<string, Segment>();
  const doors: Layout['doors'] = [];
  for (const [place, owner] of area) {
    const [col = 0, row = 0] = place.split(',').map(Number);
    for (const other of beside({ col, row })) {
      const line = between({ col, row }, other);
      const id = line.join();
      if (unit.has(id) || area.get(key(other)) === owner) continue;
      const passage = passageAt.get(id);
      if (!passage) unit.set(id, { c: line, kind: 'wall' });
      else if (passage.kind !== 'open') {
        unit.set(id, { c: line, kind: passage.kind });
        doors.push({ c: line, kind: passage.kind, link: passage.link });
      }
    }
  }

  const openings = new Set(passages.flatMap(({ between: ends }) => ends.map(key)));
  const wallLines = new Set([...unit.values()].filter(({ kind }) => kind === 'wall').map(({ c }) => c.join()));
  const props = rooms.flatMap((room, i) => furnish(room, (spec.rooms[i] as Room).contents, openings, random));

  const entrance = rooms.find((room) => room.key === spec.entrance) as PlacedRoom;
  const covered = new Set(props.flatMap(({ col, row, width, height }) =>
    Array.from({ length: width * height }, (_, i) => key({ col: col + (i % width), row: row + Math.floor(i / width) }))));
  const torches = rooms.flatMap((room) => torchesOf(room, wallLines, covered, random));
  const middle = { col: entrance.col + (entrance.width - 1) / 2, row: entrance.row + (entrance.height - 1) / 2 };
  const fromMiddle = ({ col, row }: Square) => Math.hypot(col - middle.col, row - middle.row);
  const start = entrance.squares.filter((square) => !covered.has(key(square))).sort((a, b) => fromMiddle(a) - fromMiddle(b))[0];
  if (!start) throw new LayoutProblem(`The entrance room "${entrance.key}" is too full: give it fewer contents or make it larger`);

  return {
    columns: right - left + 1 + 2 * MARGIN,
    rows: bottom - top + 1 + 2 * MARGIN,
    rooms,
    corridors,
    doors,
    walls: merged([...unit.values()]),
    props,
    torches,
    start,
  };
}

/** The same description and seed give the same layout. Throws `LayoutProblem`. */
export function layOut(spec: Dungeon, seed: string, limit: number = DUNGEON_LIMITS.squares): Layout {
  for (let i = 0; i < ATTEMPTS; i++) {
    const random = randomFrom(`${seed}/${i}`);
    const attempt = attemptAt(spec, random, limit);
    if (attempt) return finish(spec, attempt, random);
  }
  throw new LayoutProblem(
    `These rooms could not be laid out in ${limit} by ${limit} squares. Make some smaller, use fewer rooms, or give fewer links that close a circle`,
  );
}
