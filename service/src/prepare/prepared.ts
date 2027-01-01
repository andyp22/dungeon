// A map that the user prepared in Foundry, as it is kept. All of it but the scene is for the DM alone.
import type { MapScene } from '@dungeon/shared';
import { createHash } from 'node:crypto';
import type { KnownOfMap } from '../maps/book-walls';
import type { PlaceOfMap } from './places';
import type { RoomsOfMap } from './rooms';

/** Where the book tells of the rooms. The section is found anew each time, as a new import may cut the sections in another way. */
export interface PagesOfMap {
  /** SHA-256 of the file. */
  file: string;
  from: number;
  to: number;
}

export interface Prepared {
  /** The name of the copy for players that was drawn on, as in `Shown.file`. It stays, though another may be shown now. */
  file: string;
  /** The hashes of other versions of the same map, for which it stands. */
  also: string[];
  /** Players are sent all of it, so it does not tell of secret doors. */
  scene: Omit<MapScene, 'file' | 'picture'>;
  known: {
    secretDoors: KnownOfMap['secretDoors'];
    map: RoomsOfMap;
    /** What the user marked with regions and notes. Not there on a map that was taken before these were. */
    places?: PlaceOfMap[];
    /** Not there if the book has no text on it. */
    book?: PagesOfMap;
  };
}

/** What Foundry is sent, but for the name of the picture. The party arrives where the user said. */
export function sceneOf({ scene, known: { map: { start } } }: Prepared): Prepared['scene'] {
  return { ...scene, ...(start && { start }) };
}

/** What only the DM may know of that scene. */
export function knownOf(prepared: Prepared): KnownOfMap {
  const { file, scene: { gridSize }, known: { secretDoors, map, places, book } } = prepared;
  const of = createHash('sha256').update(JSON.stringify([file, sceneOf(prepared)])).digest('hex');
  return { secretDoors, rooms: map.rooms.map(({ label, middle }) => ({ label, middle })), prepared: { of, gridSize, map, ...(places?.length && { places }), ...(book && { book }) } };
}
