// What only the DM may know of a map of a book whose scene Foundry was sent.
import type { MapScene, Square } from '@dungeon/shared';
import type { PlaceOfMap } from '../prepare/places';
import type { PagesOfMap } from '../prepare/prepared';
import type { RoomsOfMap } from '../prepare/rooms';

type Place = MapScene['walls'][number]['c'];

/** Of one scene. It stays in the service. */
export interface KnownOfMap {
  /** Nothing in the walls of the scene tells of them. Each has what to do to those once it is found, a square that touches the door, and whether it is locked then. */
  secretDoors: { open: Place[]; add: Place[]; door: Place; at: Square; locked?: boolean }[];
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
