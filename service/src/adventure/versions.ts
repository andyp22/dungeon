// What is known of the pictures of an adventure, and which of them are offered as maps.
import { MAP_LIMITS } from '@dungeon/shared';
import type { FloorPlan } from './floor-plan';
import { type HandMarks, type Marks, type Part, isEmpty } from './paint-out';
import { type Measured, alike } from './picture';
import type { Carried, Problem } from './walls';

/** A map as it is shown: the copy that was made for players. */
export interface Shown {
  /** The name of the copy: the SHA-256 of what is in it, and its kind. */
  file: string;
  /** Its size in squares. The last can be cut by the edge. */
  columns: number;
  rows: number;
  /** The side of a square in the world of the game. Null if nobody knows. */
  feet: number | null;
  /** That of a square as it is drawn, where several of these make one. */
  drawn?: number;
  /** For play, or only to look at. Not there on those of an earlier version. */
  use?: Use;
  /** How much was cut off at the left and at the top, so that the first lines are at the edge. */
  crop: [number, number];
  /** The other picture that its squares and feet were measured on, and what was compared: it stays so without the picture, but only for that. */
  sizedBy?: { of: string; for: string };
  /** Says from what it was made: another is made if that changed. Not there on those of an earlier version. */
  from?: string;
  /** Its walls and doors, if what a model read of it, or of the same map with its marks, gave some that work. */
  walls?: ShownWalls;
}

/** On a picture stands nobody, and no fight takes place. */
export type Use = 'play' | 'picture';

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
  byHand: HandMarks | null;
  /** The marks of all looks but the last were painted out, and the last, a check, found none: only then may players see it. */
  clean: boolean;
  shown: Shown | null;
  /** Where its rooms and doors are, once a model was asked. It is asked once a map, and kept with one version of it. */
  floorPlan: FloorPlan | null;
  /** The version whose `floorPlan` serves this one as well, as they are surely the same map. It is kept once it is known. */
  planOf: string | null;
}

/** A map as it is, but for what a person put right. */
export type Told = MapRow & {
  /** The grid is not what was measured, but was given by a person. */
  gridGiven?: boolean;
  /** A person said that it is only to look at. */
  pictureGiven?: boolean;
};

/** How many pixels a square is for a picture on which none is known, if it is not made smaller. It is no scale. */
export const USUAL_SQUARE = 72;
/** What it stands for on one that does not say, and what a square in Foundry is: a person fills one. */
const USUAL_FEET = 5;
/** Squares of more feet are for looking at a region, and show no single rooms. */
const MOST_FEET = 20;
/** How often a map is checked at most. It is painted over before each check, if there is anything to paint. */
export const CHECKS = 3;

/**
 * The maps, with those together that look like versions of one. It can be wrong, as for floors of one house, so
 * it only serves to tell whether a map shows an inside. Squares and feet need more (`sameSquares`).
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

/** As they are drawn, or taken to be where nothing tells. */
export interface Drawn {
  columns: number;
  rows: number;
  crop: [number, number];
  /** The version on which they were measured. Not there if none was. */
  measured?: Told | undefined;
}

/** How surely what was measured is a grid. What only code found may be a floor of tiles, and is no proof. */
const proofOf = ({ gridGiven, gridDrawn }: Told) => (gridGiven ? 2 : Number(gridDrawn));

/** Whether the squares of a map are known by its own picture. */
export const isSized = (map: Told): boolean => map.grid !== null && proofOf(map) > 0;

/** The squares that are drawn on a map, as it or one of `versions` tells, which are surely the same map. `usual` is what one is if none does. */
export function drawnOn(versions: readonly Told[], map: Told, usual = USUAL_SQUARE): Drawn {
  // Its own lines first, as the players will see them.
  const measured = isSized(map) ? map : [map, ...versions].filter(({ grid }) => grid !== null).sort((a, b) => proofOf(b) - proofOf(a))[0];
  const scale = measured ? map.width / measured.width : 1;
  const size = measured?.grid ? measured.grid.size * scale : usual;
  // A line within a pixel of the edge is at the edge.
  const [left = 0, top = 0] = [measured?.grid?.x, measured?.grid?.y].map((at = 0) => (Math.min(at * scale, size - at * scale) > 1 ? Math.round(at * scale) : 0));
  return { columns: (map.width - left) / size, rows: (map.height - top) / size, crop: [left, top], measured };
}

export type Squares = Omit<Shown, 'file' | 'from' | 'walls' | 'use' | 'sizedBy'> & { use: Use };
/** Why a map that players may see is not shown all the same. */
export type HeldBack =
  /** Squares are drawn, but nobody knows how large they are, or how many feet. */
  | 'no scale'
  /** It is said to be for play, but no squares are drawn on any version. */
  | 'no squares'
  /** Only code found lines, which a person has to confirm. */
  | 'unconfirmed'
  | 'too large';

const isScene = ({ columns, rows }: Pick<Shown, 'columns' | 'rows'>) => Math.max(columns, rows) <= MAP_LIMITS.squares && Math.min(columns, rows) >= 1;

/**
 * The squares that a map has in Foundry, and what it is for. `versions` are surely the same map. On one for play a person fills one square, so a
 * drawn one of 10 feet becomes two by two. It is for play only if its scale is known: by squares that are drawn on
 * it or on another version, or that a person gave. Else it is held back, so that a person can tell, or only to look
 * at if nothing says that it is for play, or a person says that it is not.
 */
export function squaresOf(versions: readonly Told[], map: Told, usual = USUAL_SQUARE): Squares | HeldBack {
  const { measured, ...squares } = drawnOn(versions, map, usual);
  const others = versions.filter(({ hash }) => hash !== map.hash);
  const feet = measured ? (measured.feet ?? map.feet) : (map.feet ?? others.find((other) => other.feet !== null)?.feet ?? null);
  const isProven = measured !== undefined && proofOf(measured) > 0;
  const areDrawn = [map, ...others].some(({ gridDrawn }) => gridDrawn);
  if (map.pictureGiven || (feet === null ? !areDrawn : feet > MOST_FEET)) {
    const isKnown = isProven && isScene(squares);
    return { ...(isKnown ? squares : { columns: map.width / usual, rows: map.height / usual, crop: [0, 0] }), feet: isKnown ? feet : null, use: 'picture' };
  }
  if (feet === null) return 'no scale';
  if (!isProven) return measured ? 'unconfirmed' : areDrawn ? 'no scale' : 'no squares';
  const times = feet % USUAL_FEET ? 1 : feet / USUAL_FEET;
  const made = { ...squares, columns: squares.columns * times, rows: squares.rows * times };
  return isScene(made) ? { ...made, feet: times > 1 ? USUAL_FEET : feet, ...(times > 1 && { drawn: feet }), use: 'play' } : 'too large';
}
