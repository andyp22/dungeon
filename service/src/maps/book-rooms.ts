// What the DM is told of the rooms of a prepared map: what is next to each as the doors are now, and where the book tells of it. For the DM alone.
import type { CommandData, Square, WallPlace } from '@dungeon/shared';
import type { BookSection } from '../adventure/reading';
import { linkRooms } from '../prepare/book-link';
import { type Way, roomFinder } from '../prepare/rooms';
import type { KnownOfMap } from './book-walls';

type By = Way['by'];

/** What `read_scene` tells of the doors that everyone sees. */
export type DoorsNow = Pick<NonNullable<CommandData<'read_scene'>['scene']>, 'doors'> & { lockedDoors: { at: Square }[] };

export interface LeadsTo {
  /** By its label, or a corridor by its name in `corridors`. Null if it leads to no other room. */
  room: string | null;
  by: By;
  /** A square beside the way. */
  at: Square;
}

export interface RoomNow {
  label: string;
  middle: Square;
  /** As `read_adventure` takes it, the page if it is not the first. `exact` if it is only the nearest that was found. */
  read?: { section: string; page?: number; exact?: false };
  leadsTo?: LeadsTo[];
}

/** How far the middle of a door may be from that of the square beside it, in squares. */
const NEAR = 1.6;

export interface RoomsNow {
  rooms: RoomNow[];
  /** What the corridors, yards and other places without a label lead to, by which way. Told once, as many rooms can lie on one. */
  corridors?: Record<string, Partial<Record<By, string[]>>>;
}

const same = (one: Square, other: Square) => one.col === other.col && one.row === other.row;
const placeKey = (place: readonly number[]) => place.join();

/** The ways as they are now: a secret door that was found and a lock that was opened are ordinary doors. */
function waysNow({ secretDoors, prepared }: KnownOfMap, now: DoorsNow | undefined): Way[] {
  if (!prepared) return [];
  const { map, gridSize } = prepared;
  if (!now?.doors) return map.ways;
  const labelAt = roomFinder(map);
  const measured = (c: WallPlace) => {
    const [x1, y1, x2, y2] = c.map((value) => value / gridSize) as WallPlace;
    const [x, y, long] = [(x1 + x2) / 2, (y1 + y2) / 2, Math.hypot(x2 - x1, y2 - y1) || 1];
    const side = (which: number) => labelAt({ col: Math.floor(x - (which * (y2 - y1)) / long), row: Math.floor(y + (which * (x2 - x1)) / long) }) ?? null;
    const isLocked = now.lockedDoors.some(({ at }) => same(at, { col: Math.floor(x), row: Math.floor(y) }));
    return { key: placeKey(c), x, y, between: [side(0.5), side(-0.5)], isLocked };
  };
  const hidden = secretDoors.map(({ door }) => measured(door));
  const isHidden = new Set(hidden.map(({ key }) => key));
  const seen = now.doors.map(measured);
  const isSeen = new Set(seen.map(({ key }) => key));
  const plain = seen.filter(({ key }) => !isHidden.has(key));

  return map.ways.map((way) => {
    if (way.by === 'open') return way;
    const far = ({ x, y }: { x: number; y: number }) => Math.hypot(x - way.at.col - 0.5, y - way.at.row - 0.5);
    const near = (way.by === 'secret' ? hidden : plain).filter((door) => far(door) <= NEAR).sort((a, b) => far(a) - far(b));
    const sides = (between: readonly (string | null)[]) => JSON.stringify([...between].sort());
    const ours = near.filter(({ between }) => sides(between) === sides(way.between));
    // Both wings of a door are one way.
    const doors = (ours.length ? ours : near.slice(0, 1)).filter(({ key }) => isSeen.has(key));
    return doors.length ? { ...way, by: doors.every(({ isLocked }) => isLocked) ? 'locked' : 'door' } : way;
  });
}

/** Gives for a square the label of its room. Nothing on a map that was not prepared. */
export function roomOf({ prepared }: Pick<KnownOfMap, 'rooms' | 'secretDoors' | 'prepared'>): (square: Square) => string | undefined {
  return prepared ? roomFinder(prepared.map) : () => undefined;
}

/** `sections` are those of the book as it is now. Without `now` the doors are as they were drawn. */
export function roomsNow(known: KnownOfMap, sections: readonly BookSection[], now?: DoorsNow): RoomsNow {
  const corridor = (passage: number | undefined) => `corridor ${passage}`;
  const joined = waysNow(known, now).map(({ between: [one, other], by, at, passages = [] }) => ({ ends: [one ?? corridor(passages[0]), other ?? corridor(passages.at(-1))] as const, isRoom: [one !== null, other !== null], by, at }));
  const from = (place: string, isRoom: boolean) => joined.flatMap(({ ends, isRoom: rooms, by, at }) => [0, 1].flatMap((end) => (ends[end] === place && rooms[end] === isRoom ? [{ room: ends[1 - end]!, by, at }] : [])));
  const names = new Set(joined.flatMap(({ ends, isRoom }) => ends.filter((_name, end) => !isRoom[end])));
  const leading = [...names].map((name) => [name, from(name, false)] as const).filter(([, ways]) => new Set(ways.map(({ room }) => room)).size > 1);
  const onward = new Map(leading.map(([name, ways]) => {
    const to: Partial<Record<By, string[]>> = {};
    for (const { by, room } of ways) if (!to[by]?.includes(room)) to[by] = [...(to[by] ?? []), room];
    return [name, to];
  }));

  const labels = new Set(known.rooms.map(({ label }) => label));
  const book = known.prepared?.book;
  // That the pages are there was checked when they were given. A book may end with pages without text.
  const { places } = book ? linkRooms(sections, book, [...labels], { pages: book.to }) : { places: [] };
  const rooms = known.rooms.map(({ label, middle }): RoomNow => {
    const { section, page, exact } = places.find((place) => place.label === label) ?? {};
    const leadsTo = from(label, true).map(({ room, ...way }) => ({ room: names.has(room) && !onward.has(room) ? null : room, ...way }));
    return {
      label,
      middle,
      ...(section !== undefined && { read: { section, ...(page !== undefined && page > 1 && { page }), ...(!exact && { exact: false as const }) } }),
      ...(leadsTo.length && { leadsTo }),
    };
  });
  return { rooms, ...(onward.size && { corridors: Object.fromEntries(onward) }) };
}
