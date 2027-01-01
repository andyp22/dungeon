// The walls of a map of a book as Foundry is sent them, which every player's client then has, and what only the DM may know of them.
import type { MapScene, Square } from '@dungeon/shared';
import type { Carried, Secret } from '../adventure/walls';
import type { PlaceOfMap } from '../prepare/places';
import type { PagesOfMap } from '../prepare/prepared';
import type { RoomsOfMap } from '../prepare/rooms';

type Wall = MapScene['walls'][number];

type Place = Wall['c'];

/** Of one scene. It stays in the service. */
export interface KnownOfMap {
  /** Nothing in the walls of the scene tells of them. Each has what to do to those once it is found, a square that touches the door, and whether it is locked then. */
  secretDoors: { open: Place[]; add: Place[]; door: Place; at: Square; locked?: boolean }[];
  /** The same for ways between rooms that would be closed off from each other, though the map shows no door, with the labels of those rooms. Not there on scenes of an earlier version. */
  unmarkedWays?: { open: Place[]; add: Place[]; door: Place; at: Square; between: string[] }[];
  /** By the number or letter that the book gives them, with a square to stand in. */
  rooms: { label: string; middle: Square }[];
  /** Only of a map that the user prepared. */
  prepared?: {
    /** Says of which scene, so that what is put right later is known to be of the same. */
    of: string;
    /** How many pixels of the scene a square is. */
    gridSize: number;
    map: RoomsOfMap;
    places?: PlaceOfMap[];
    /** Of its picture, by which it is told from the other maps of the book. Only what the store gives has it. */
    hash?: string;
    book?: PagesOfMap;
  };
}

/** `gridSize` is how many pixels of the scene a square is. */
export function wallsOfBook({ lines, doors, secrets, ways = [], rooms }: Carried, gridSize: number): { walls: Wall[]; known: KnownOfMap } {
  /** In pixels. All run the same way: how one is written must tell nothing. None if it is too short to be a wall. */
  const placed = (c: readonly number[]): Place[] => {
    const [x1, y1, x2, y2] = c.map((value) => Math.round(value * gridSize)) as Place;
    if (x1 === x2 && y1 === y2) return [];
    return [x1 < x2 || (x1 === x2 && y1 < y2) ? [x1, y1, x2, y2] : [x2, y2, x1, y1]];
  };
  const walls = new Map<string, Wall>();
  // A door takes the place of a wall that lies where it does.
  for (const { c, kind } of [...lines.map((line) => ({ c: line, kind: 'wall' as const })), ...doors]) {
    for (const place of placed(c)) walls.set(place.join(), { c: place, kind });
  }
  const hidden = ({ open, add, door: given }: Secret): KnownOfMap['secretDoors'] => {
    const [door] = placed(given);
    const gaps = open.flatMap(placed);
    if (!door || !gaps.length) return [];
    const at = { col: Math.floor((door[0] + door[2]) / 2 / gridSize), row: Math.floor((door[1] + door[3]) / 2 / gridSize) };
    return [{ open: gaps, add: add.flatMap(placed), door, at }];
  };
  return {
    walls: [...walls.values()].sort(({ c: a }, { c: b }) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]),
    known: { secretDoors: secrets.flatMap(hidden), unmarkedWays: ways.flatMap((way) => hidden(way).map((made) => ({ ...made, between: way.between }))), rooms: rooms.map(({ label, at }) => ({ label, middle: at })) },
  };
}
