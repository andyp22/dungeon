// What is known of the pictures of an adventure, and which of them are offered as maps.
import { MAP_LIMITS } from '@dungeon/shared';
import type { FloorPlan } from './floor-plan';
import { type Marks, type Part, isEmpty } from './paint-out';
import { type Measured, alike } from './picture';
import type { Carried, Problem } from './walls';

/** A map as it is shown: the copy that was made for players. */
export interface Shown {
  /** The name of the copy: the SHA-256 of what is in it, and its kind. */
  file: string;
  /** Its size in squares. The last can be cut by the edge. */
  columns: number;
  rows: number;
  /** The side of a square in the world of the game. Null if that and the size of the squares are only a guess. */
  feet: number | null;
  /** How much was cut off at the left and at the top, so that the first lines are at the edge. */
  crop: [number, number];
  /** Says from what it was made: another is made if that changed. Not there on those of an earlier version. */
  from?: string;
  /** Its walls and doors, if what a model read of it, or of the same map with its marks, gave some that work. */
  walls?: ShownWalls;
}

export type ShownWalls = {
  /** The picture whose `floorPlan` they are made of. */
  of: string;
  /** Says from what they were made: they are made again if that changed. */
  from: string;
} & (Carried | { problem: Problem });

/** What is known of a picture: what the model said and what code measured. It is about the book, and so the DM's secret. */
export interface MapRow extends Measured {
  /** Of the file, or of the pixels of a picture in a PDF. SHA-256. */
  hash: string;
  inPdf: boolean;
  /** It is still in the folder. */
  used: boolean;
  isMap: boolean;
  /** The first look found nothing on it that players must not see. */
  forPlayers: boolean;
  gridDrawn: boolean;
  /** As the model read it. Null if it could not tell. */
  feet: number | null;
  place: string;
  description: string;
  /** The part of the picture that is the map, in thousandths. Null for all of it. All else here is of that part. */
  area: Part | null;
  /** What each look found that players must not see, in the order of the looks. */
  marks: Marks[];
  /** What a person gave to be painted over before those. It is no look. Null if nothing. */
  byHand: Marks | null;
  /** The marks of all looks but the last were painted out, and the last, a check, found none: only then may players see it. */
  clean: boolean;
  shown: Shown | null;
  /** Where its rooms and doors are, once a model was asked. It is asked once a map, and kept with one version of it. */
  floorPlan: FloorPlan | null;
  /** The version whose `floorPlan` serves this one as well, as they are surely the same map. It is kept once it is known. */
  planOf: string | null;
}

/** What a square is when no version of a map tells. */
const USUAL_SQUARE = 72;
/** What it stands for on a map for fights that does not say. */
const USUAL_FEET = 5;
/** How often a map is checked at most. It is painted over before each check, if there is anything to paint. */
export const CHECKS = 3;

/**
 * The maps, with those together that look like versions of one. It can be wrong for floors of one house, so
 * it only serves to tell the size of the squares, and never hides a map.
 */
export function versionsOf(rows: readonly MapRow[]): MapRow[][] {
  const groups: MapRow[][] = [];
  for (const row of rows) {
    if (!row.isMap) continue;
    const group = groups.find((versions) => versions.some((version) => alike(version, row)));
    if (group) group.push(row);
    else groups.push([row]);
  }
  return groups;
}

/** Fewer signs of a grid are better: Foundry draws its own. */
export const signs = ({ gridDrawn, grid }: MapRow) => Number(gridDrawn) + Number(grid !== null);

/** Whether marks were found on it or given by a person, and so it can only be shown painted over. */
export const isMarked = ({ marks, byHand }: MapRow): boolean => byHand !== null || !marks.every(isEmpty);

/** Whether another check can still make a map that players may see of it. The first look is not enough for that. */
export const isOpen = ({ used, isMap, clean, marks }: MapRow): boolean => used && isMap && !clean && marks.length <= CHECKS && (marks.length <= 1 || !isEmpty(marks.at(-1)!));

/** The squares of one version, as it or another of them tells. Nothing if a scene cannot be that large. */
export function squaresOf(versions: readonly MapRow[], map: MapRow): Omit<Shown, 'file' | 'from' | 'walls'> | undefined {
  // Its own lines first, as the players will see them. What was measured where the model saw no grid counts least.
  const measured = [map, ...versions].filter(({ grid }) => grid !== null).sort((a, b) => Number(b.gridDrawn) - Number(a.gridDrawn))[0];
  const scale = measured ? map.width / measured.width : 1;
  const size = measured?.grid ? measured.grid.size * scale : USUAL_SQUARE;
  // A line within a pixel of the edge is at the edge.
  const [left = 0, top = 0] = [measured?.grid?.x, measured?.grid?.y].map((at = 0) => (Math.min(at * scale, size - at * scale) > 1 ? Math.round(at * scale) : 0));
  const [columns, rows] = [(map.width - left) / size, (map.height - top) / size];
  if (Math.max(columns, rows) > MAP_LIMITS.squares || Math.min(columns, rows) < 1) return undefined;
  // Without lines the squares are only known on a map for fights that came as a file: those are all drawn alike.
  const isUsual = !map.inPdf && !map.gridDrawn && map.feet === USUAL_FEET;
  const feet = measured ? (measured.feet ?? map.feet) : isUsual ? USUAL_FEET : null;
  return { columns, rows, feet, crop: [left, top] };
}
