// What the DM is told of the places that the user marked on a prepared map. For the DM alone: it stays in the service.
import type { Square } from '@dungeon/shared';
import { type PreparedMap, bookId } from '../db/store';
import { mayShare } from '../prepare/book-link';
import { type PlaceOfMap, beside, middleOf, readName, roomAround } from '../prepare/places';
import { type RoomsOfMap, labelKey, roomFinder, squaresOf } from '../prepare/rooms';
import type { KnownOfMap } from './book-walls';

export interface PlaceNow {
  /** As the user wrote it. */
  name: string;
  /** In which it lies, by its label. */
  room?: string;
  /** In its middle, and in that room if it has a square of it. */
  at: Square;
  /** Columns by rows, if it is more than one square. */
  size?: string;
  /** Of a note. */
  text?: string;
  leadsTo?: {
    room: string;
    /** The id of the map to show, if the room is not on this one. */
    map?: string;
    /** Where one comes out. */
    at?: Square;
    note?: string;
  };
}

const NO_MAP = 'no map of it yet';
const SEVERAL = 'on several maps, and it is not known which is meant';
const OTHER_PAGES = 'that map is of other pages of the book, so it may be another place';

const isSame = (one: string | undefined, other: string | undefined) => one !== undefined && other !== undefined && labelKey(one) === labelKey(other);

/** A place with what its name says. */
interface Read {
  place: PlaceOfMap;
  squares: Square[];
  room: string | undefined;
  /** What it is, such as stairs. */
  words: ReadonlySet<string>;
  to: string | undefined;
}

function read(map: RoomsOfMap, places: readonly PlaceOfMap[], elsewhere: readonly string[]): Read[] {
  const labels = map.rooms.map(({ label }) => label);
  const labelAt = roomFinder(map);
  return places.map((place) => {
    const { room, rest, to } = readName(place.name, labels, elsewhere);
    const squares = squaresOf(map, place);
    return { place, squares, room: room ?? roomAround(labelAt, squares), words: new Set(rest.toLowerCase().match(/[\p{L}\p{N}]+/gu)), to };
  });
}

const inRoom = (map: RoomsOfMap, label: string | undefined) => map.rooms.filter((room) => isSame(room.label, label)).flatMap((room) => squaresOf(map, room));

/** The places in a room that lead back to where one came from, the one that is most like that first. */
function back(places: readonly Read[], from: Read, room: string): Read[] {
  const alike = ({ words }: Read) => [...words].filter((word) => from.words.has(word)).length;
  return places.filter((place) => place !== from && isSame(place.room, room) && isSame(place.to, from.room)).sort((a, b) => alike(b) - alike(a));
}

/** Where one comes out in a room. */
function arrival(map: RoomsOfMap, room: string, [place]: readonly Read[]): Square | undefined {
  return (place && beside(place.squares, inRoom(map, room))) ?? map.rooms.find(({ label }) => isSame(label, room))?.middle;
}

/** `all` are the prepared maps of the adventure that the game runs, as they are now: another floor may be prepared later than this one. */
export function placesNow({ prepared }: KnownOfMap, all: readonly PreparedMap[]): PlaceNow[] {
  if (!prepared?.places?.length) return [];
  const { map, book, hash } = prepared;
  const versions = new Set(all.flatMap(({ also }) => also));
  const others = all.filter((other) => other.hash !== hash && !versions.has(other.hash));
  const places = read(map, prepared.places, others.flatMap(({ known }) => known.map.rooms.map(({ label }) => label)));
  const labels = map.rooms.map(({ label }) => label);

  const leadsTo = (from: Read & { to: string }): PlaceNow['leadsTo'] => {
    const here = labels.find((label) => isSame(label, from.to));
    // One that leads to a room with the number of its own means that of another floor.
    if (here !== undefined && !isSame(here, from.room)) {
      const at = arrival(map, here, back(places, from, here));
      return { room: here, ...(at && { at }) };
    }
    const found = others.flatMap((other) => {
      const room = other.known.map.rooms.find(({ label }) => isSame(label, from.to))?.label;
      return room === undefined ? [] : [{ other, room, returns: back(read(other.known.map, other.known.places ?? [], labels), from, room), isNear: mayShare(book, other.known.book) }];
    });
    const near = book ? found.filter(({ other, isNear }) => isNear && other.known.book) : [];
    let chosen = near.length ? near : found;
    if (chosen.length > 1) {
      const returning = chosen.filter(({ returns }) => returns.length);
      if (returning.length) chosen = returning;
    }
    const [one, another] = chosen;
    if (!one) return { room: from.to, note: NO_MAP };
    if (another) return { room: one.room, note: SEVERAL };
    const at = arrival(one.other.known.map, one.room, one.returns);
    return { room: one.room, map: bookId(one.other.hash), ...(at && { at }), ...(!one.isNear && !one.returns.length && { note: OTHER_PAGES }) };
  };

  return places.flatMap((each): PlaceNow[] => {
    const { place: { name, text }, squares, room, to } = each;
    const own = inRoom(map, room);
    const isIn = new Set(own.map(({ col, row }) => row * map.columns + col));
    const at = squares.some(({ col, row }) => isIn.has(row * map.columns + col)) ? beside(squares, own) : middleOf(squares);
    if (!at) return [];
    const long = (field: 'col' | 'row') => squares.reduce((most, square) => Math.max(most, square[field]), 0) - squares.reduce((least, square) => Math.min(least, square[field]), Infinity) + 1;
    return [{
      name, ...(room !== undefined && { room }), at, ...(squares.length > 1 && { size: `${long('col')} x ${long('row')}` }), ...(text && { text }),
      ...(to !== undefined && { leadsTo: leadsTo({ ...each, to }) }),
    }];
  });
}

/** Whether the other maps have to be asked for. */
export const mayLeadOn = ({ prepared }: KnownOfMap): boolean => prepared?.places?.some(({ name }) => /\bto\s/i.test(name)) ?? false;

/** Gives the names of the places in which a creature stands, by the square at its top left and how many it has on a side. */
export function placesOf({ prepared }: KnownOfMap): (square: Square, size?: number) => string[] {
  const { map, places = [] } = prepared ?? {};
  if (!map) return () => [];
  const all = places.map((place) => ({ name: place.name, squares: new Set(squaresOf(map, place).map(({ col, row }) => row * map.columns + col)) }));
  return ({ col, row }, size = 1) => {
    const side = Array.from({ length: Math.max(1, Math.ceil(size)) }, (_, i) => i);
    const under = side.flatMap((down) => side.flatMap((over) => (col + over < 0 || col + over >= map.columns ? [] : [(row + down) * map.columns + col + over])));
    return [...new Set(all.filter(({ squares }) => under.some((at) => squares.has(at))).map(({ name }) => name))];
  };
}
