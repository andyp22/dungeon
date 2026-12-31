// The walls that the user drew, as Foundry is sent them. Every player's client then has them, so nothing in them may tell where a secret door is.
import { type WallPlace, withoutGaps } from '@dungeon/shared';
import type { KnownOfMap } from '../maps/book-walls';

/** A wall as Foundry has it, with all that is sent of it and nothing else. What is not named here is passed on as it is. */
export interface DrawnWall {
  /** In pixels from the corner of the picture. */
  c: WallPlace;
  move: number;
  sight: number;
  /** The side it works from, seen along the wall: 0 both, 1 left, 2 right. */
  dir?: number;
  /** 1 a door, 2 a secret one. */
  door: 0 | 1 | 2;
  /** 1 open, 2 locked. */
  ds: 0 | 1 | 2;
}

/** What to do to the walls once it is found. It stays in the service. */
export type SecretDoor = KnownOfMap['secretDoors'][number] & { locked: boolean };

interface Piece<Wall> {
  wall: Wall;
  /** The ends of all that it was joined from. */
  points: [number, number][];
}

/** How far a gap may be from its wall, in pixels, as in `openWay` of the module. Ends that are no further apart are one. */
const OFF_WALL = 2;
/** How far the ends may be from the line of the wall that they are joined to. Half of the above, as two may be off to different sides. */
const OFF_LINE = 1;

const endsOf = ([x1, y1, x2, y2]: WallPlace): [number, number][] => [[x1, y1], [x2, y2]];
const isAt = ([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]) => Math.hypot(ax - bx, ay - by) <= OFF_WALL;

/** In whole pixels, and all the same way: how one is drawn must tell nothing. Nothing if it is too short to be a wall. */
function straightened<Wall extends DrawnWall>(wall: Wall): Wall[] {
  const [x1, y1, x2, y2] = wall.c.map(Math.round) as WallPlace;
  if (x1 === x2 && y1 === y2) return [];
  if (x1 < x2 || (x1 === x2 && y1 < y2)) return [{ ...wall, c: [x1, y1, x2, y2] }];
  return [{ ...wall, c: [x2, y2, x1, y1], ...(wall.dir && { dir: 3 - wall.dir }) }];
}

/** All but the place, in one order. */
const settings = (wall: DrawnWall) => JSON.stringify(Object.entries(wall).filter(([field]) => field !== 'c').sort(([a], [b]) => (a < b ? -1 : 1)));

/** From end to end of both, if all of them lies in one line. */
function spanOf(points: readonly [number, number][]): WallPlace | undefined {
  const [first, ...others] = [...points].sort(([ax, ay], [bx, by]) => ax - bx || ay - by) as [[number, number], ...[number, number][]];
  const last = others.reduce((far, point) => (Math.hypot(point[0] - first[0], point[1] - first[1]) > Math.hypot(far[0] - first[0], far[1] - first[1]) ? point : far), first);
  const long = Math.hypot(last[0] - first[0], last[1] - first[1]);
  if (!long) return undefined;
  const isIn = points.every(([x, y]) => Math.abs((x - first[0]) * (last[1] - first[1]) - (y - first[1]) * (last[0] - first[0])) / long <= OFF_LINE);
  return isIn ? [...first, ...last] : undefined;
}

const lengthOf = ([x1, y1, x2, y2]: WallPlace) => Math.hypot(x2 - x1, y2 - y1);

/** `normal` is what a plain wall has: for a door that no wall touches whose settings it could take. */
export function hideSecretDoors<Wall extends DrawnWall>(drawn: readonly Wall[], { gridSize, columns, rows, normal }: { gridSize: number; columns: number; rows: number; normal: Omit<Wall, 'c'> }): { walls: Wall[]; secretDoors: SecretDoor[] } {
  const inOrder = ({ c: a }: Wall, { c: b }: Wall) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
  const placed = drawn.flatMap(straightened).sort(inOrder);
  const pieces = new Set<Piece<Wall>>(placed.map((wall) => ({ wall, points: endsOf(wall.c) })));
  const secretDoors: SecretDoor[] = [];

  for (const secret of [...pieces].filter(({ wall }) => wall.door === 2)) {
    const { c: door, ds } = secret.wall;
    pieces.delete(secret);
    const col = Math.floor((door[0] + door[2]) / 2 / gridSize);
    const row = Math.floor((door[1] + door[3]) / 2 / gridSize);
    secretDoors.push({ open: [door], add: [], door, at: { col: Math.max(0, Math.min(columns - 1, col)), row: Math.max(0, Math.min(rows - 1, row)) }, locked: ds === 2 });

    const [left, right, top, bottom] = [door[0], door[2], Math.min(door[1], door[3]), Math.max(door[1], door[3])];
    const near = [...pieces].filter(({ wall: { c } }) => c[0] <= right + OFF_WALL && c[2] >= left - OFF_WALL && Math.min(c[1], c[3]) <= bottom + OFF_WALL && Math.max(c[1], c[3]) >= top - OFF_WALL);
    const plain = near.filter(({ wall }) => wall.door === 0);
    const touches = ({ wall }: Piece<Wall>, corner: [number, number]) => endsOf(wall.c).some((end) => isAt(end, corner));
    /** The length that both have, if they lie in one line. */
    const shared = (piece: Piece<Wall>) => {
      const span = spanOf([...piece.points, ...secret.points]);
      return span && lengthOf(piece.wall.c) + lengthOf(door) - lengthOf(span);
    };
    const lies = new Map(plain.map((piece) => [piece, shared(piece)]));
    const isOver = (piece: Piece<Wall>) => (lies.get(piece) ?? 0) > OFF_WALL;
    const isBeside = (piece: Piece<Wall>) => endsOf(door).some((corner) => touches(piece, corner));

    // Players must not see or walk through it, so not every wall can be gone by.
    const model = plain.filter(({ wall }) => wall.move === normal.move && wall.sight === normal.sight && !wall.dir);
    const inLine = model.filter((piece) => lies.get(piece) !== undefined && (isOver(piece) || isBeside(piece)));
    const isNormal = ({ wall }: Piece<Wall>) => settings(wall) === settings({ ...normal, c: door });
    const like = inLine.find(isNormal) ?? inLine[0] ?? model.find(isBeside);
    let joined: Piece<Wall> = { wall: { ...(like?.wall ?? normal), c: door } as Wall, points: secret.points };

    for (const piece of plain) {
      if (settings(piece.wall) !== settings(joined.wall) || lies.get(piece) === undefined) continue;
      // Where a third wall ends, the joint stays: that one would end at the middle of a wall.
      const meets = endsOf(door).some((corner) => touches(piece, corner) && !near.some((other) => other !== piece && touches(other, corner)));
      if (!isOver(piece) && !meets) continue;
      const points = [...joined.points, ...piece.points];
      const span = spanOf(points);
      if (!span || !withoutGaps(span, [door], OFF_WALL)) continue;
      pieces.delete(piece);
      joined = { wall: { ...joined.wall, c: span }, points };
    }
    pieces.add(joined);
  }

  // The order of the fields must not tell either.
  const inOneOrder = (wall: Wall) => Object.fromEntries(Object.entries(wall).sort(([a], [b]) => (a < b ? -1 : 1))) as unknown as Wall;
  return {
    walls: [...pieces].map(({ wall }) => wall).sort((a, b) => inOrder(a, b) || (settings(a) < settings(b) ? -1 : 1)).map(inOneOrder),
    secretDoors,
  };
}
