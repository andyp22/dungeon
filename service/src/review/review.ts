/**
 * What `npm run maps:review` puts into the world in which maps are checked by hand. It takes the way of
 * play: the library gives the scene, and the module makes it over the bridge. Maps are only ever called by
 * their number: the user is also the player.
 */
import { type Command, type CommandArgs, type CommandData, type CommandName, type CommandResult, type MapScene, type Square, mapFileSchema, soundFileSchema, tileFileSchema } from '@dungeon/shared';
import { randomInt, randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { MapRow } from '../adventure/versions';
import { bookId } from '../db/store';
import type { KnownOfMap } from '../maps/book-walls';
import { type Maps, MapProblem, type NameFor } from '../maps/library';
import { walkable } from '../prepare/walkable';

const USAGE = [
  'How to use it:',
  '  npm run maps:review -- "<adventure name>" --maps=34,7,9 [--shots=<folder>]',
  '  npm run maps:review -- --remove',
].join('\n');

export type Asked = { remove: true } | { adventure: string; numbers: number[]; shots?: string; remove?: undefined };

export function asksOf(argv: string[]): Asked {
  if (argv.length === 1 && argv[0] === '--remove') return { remove: true };
  const valueOf = (option: string) => argv.filter((arg) => arg.startsWith(`${option}=`)).map((arg) => arg.slice(option.length + 1).trim());
  const [maps = '', ...more] = valueOf('--maps');
  const [shots, ...others] = valueOf('--shots');
  const [adventure, ...rest] = argv.filter((arg) => !/^--(maps|shots)=/.test(arg));
  const numbers = maps.split(',').map((number) => number.trim());
  if (!adventure?.trim() || adventure.startsWith('--') || rest.length || more.length || others.length || shots === '' || !numbers.every((number) => /^[1-9]\d{0,8}$/.test(number))) throw new Error(USAGE);
  return { adventure, numbers: [...new Set(numbers.map(Number))], ...(shots && { shots }) };
}

/** Pictures of a book's maps must not get where they could be committed: of the repository only `data` is ignored. */
export function shotsFolder(given: string, repository: string): string {
  const path = resolve(given);
  const isIn = (folder: string) => {
    const from = relative(folder, path);
    return !from.startsWith('..') && !isAbsolute(from);
  };
  if (isIn(repository) && !isIn(join(repository, 'data'))) throw new Error('The pictures could be committed from there. Give a folder under data/, or one outside of the repository.');
  return path;
}

/** Whether it is the name of a copy in Foundry's data folder: of a map, or of its tiles and sounds. Only such a name is made into a path. */
export const isCopy = (file: string) => [mapFileSchema, tileFileSchema, soundFileSchema].some((schema) => schema.safeParse(file).success);

/** Without those that are easily taken for another. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
/** For a world that others may be able to reach. */
export const easyPassword = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

/** What was seen of one map. */
export type Seen = { number: number } & Record<string, unknown>;

/** Looks at each. One that fails is noted with what was seen of it until then, and the others are looked at all the same. */
export async function lookAtAll<Map extends { number: number }>(maps: readonly Map[], look: (map: Map, result: Seen) => Promise<void>, signal?: AbortSignal): Promise<Seen[]> {
  const results: Seen[] = [];
  for (const map of maps) {
    const result: Seen = { number: map.number };
    try {
      await look(map, result);
    } catch (error) {
      signal?.throwIfAborted();
      result.problem = `It could not be looked at to the end: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]}`;
    }
    results.push(result);
  }
  return results;
}

/** Doors are taken to be open. */
const isShut = (wall: MapScene['walls'][number]) => ('kind' in wall ? wall.kind !== 'door' && wall.kind !== 'locked' && wall.kind !== 'object' : wall.move !== 0 && !wall.door);
const walks = ({ walls, ...scene }: MapScene) => walkable({ ...scene, lines: walls.filter(isShut).map(({ c }) => c) });

/** How many squares can be walked to from one, with all doors open, and whether one of them is at the edge of the map. */
export function roomAround(scene: MapScene, { col, row }: Square): { squares: number; atEdge: boolean } {
  const { columns, from, edge } = walks(scene);
  const reached = from([row * columns + col]);
  return { squares: reached.size, atEdge: edge.some((at) => reached.has(at)) };
}

/**
 * Where the test character is put. Nothing if that is left to the module, which takes the place to begin of the map
 * or else its middle: with no such place, and floor that is known, it is the floor nearest to the middle.
 */
export function placeFor(scene: MapScene, known: KnownOfMap | undefined, isSolid: boolean): Square | undefined {
  if (scene.start || !scene.walls.length) return undefined;
  const map = walks(scene);
  const floor = isSolid ? [...map.from(map.edge)].map((at) => ({ col: at % map.columns, row: Math.floor(at / map.columns) })) : (known?.rooms ?? []).map(({ middle }) => middle);
  const far = ({ col, row }: Square) => Math.hypot(col - Math.floor(map.columns / 2), row - Math.floor(map.rows / 2));
  return floor.sort((a, b) => far(a) - far(b))[0];
}

/** `sameAs` is the number of the prepared map that stands for it, if there is one. */
export type NumberedMap = MapRow & { sameAs?: number };

/** Why the library does not offer a map to the DM. It says nothing of what is on it. */
export function whyNot(row: NumberedMap | undefined): string {
  if (!row) return 'there is no such number in this adventure';
  if (!row.used) return 'its picture is no longer in the folder of the adventure';
  if (!row.isMap) return 'it is not a map';
  if (!row.clean) return 'it has not passed its check for what players must not see';
  if (!row.shown) return 'it is held back, as its scale is not known or it is too large';
  if (!row.shown.use) return 'it was stored by an earlier version. Run npm run adventure:maps first';
  if (row.sameAs !== undefined) return `it is the same as map ${row.sameAs}, which is prepared`;
  return 'its picture is missing or cannot be used. npm run adventure:maps makes it anew';
}

export interface Made {
  number: number;
  /** Not there if it was left out, and then `reason` is. */
  sceneId?: string;
  reason?: string;
  scene?: MapScene;
  /** Whether the test character stands where it can walk about. Not there on a map that is only to look at. */
  isFree?: boolean;
}

type Send = <Name extends CommandName>(name: Name, args: CommandArgs<Name>) => Promise<CommandData<Name>>;
/** The module, or the library, says no. The message is safe to print. */
class Refused extends Error {}

/** One scene for each of these maps that the DM would be offered, with the test character on those for play. */
export async function makeScenes({ numbers, rows, maps, nameFor, tester, execute, log, signal }: {
  numbers: readonly number[];
  /** The maps of the adventure, by their number. */
  rows: ReadonlyMap<number, NumberedMap>;
  maps: Maps;
  nameFor: NameFor;
  /** The id of the test character. */
  tester: string;
  execute: (command: Command) => Promise<CommandResult>;
  log: (line: string) => void;
  signal?: AbortSignal | undefined;
}): Promise<Made[]> {
  const send: Send = async (name, args) => {
    const result = await execute({ id: `review-${randomUUID()}`, name, args } as Command);
    if (!result.ok) throw new Refused(result.error.message);
    return result.data as CommandData<typeof name>;
  };
  const said = (error: unknown) => {
    if (error instanceof Refused || error instanceof MapProblem) return error.message;
    throw error;
  };

  const made: Made[] = [];
  for (const number of numbers) {
    signal?.throwIfAborted();
    const leaveOut = (reason: string) => {
      log(`Map ${number}: left out: ${reason}`);
      made.push({ number, reason });
    };
    const row = rows.get(number);
    const id = row && bookId(row.hash);
    if (!id || !(await maps.has(id))) {
      leaveOut(whyNot(row));
      continue;
    }
    let known: KnownOfMap | undefined;
    let scene: MapScene;
    let sceneId: string;
    try {
      scene = await maps.scene(id, (hash, kind, book) => {
        // The files of its tiles and sounds are named too, and nothing is known of those.
        known = book?.known ?? known;
        return nameFor(hash, kind, book);
      });
      sceneId = (await send('activate_scene', { map: scene })).id;
    } catch (error) {
      leaveOut(said(error));
      continue;
    }
    const twin = made.find((other) => other.sceneId === sceneId);
    if (twin) {
      leaveOut(`it is the same as map ${twin.number}`);
      continue;
    }
    if (scene.picture) {
      log(`Map ${number}: made, only to look at`);
      made.push({ number, sceneId, scene });
      continue;
    }
    const isSolid = (await maps.about(id)).buildings !== undefined;
    const at = placeFor(scene, known, isSolid);
    try {
      const { creatures } = await send('spawn', { creatureId: tester, count: 1, ...(at && { at }), disposition: 'friendly', onMap: true });
      const stands = creatures[0]?.at;
      const room = stands ? roomAround(scene, stands) : undefined;
      made.push({ number, sceneId, scene, isFree: room !== undefined && room.squares > 1 && (!isSolid || room.atEdge) });
      log(`Map ${number}: made`);
    } catch (error) {
      log(`Map ${number}: made, but the test character could not be put on it: ${said(error)}`);
      made.push({ number, sceneId, scene, isFree: false });
    }
  }
  return made;
}
