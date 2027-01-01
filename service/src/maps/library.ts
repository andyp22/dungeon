/** The maps the user supplies, in one folder, those painted for a game or of its book, and how one gets into Foundry. */
import { draw, summarise, toScene, type RoomsSummary } from '@dungeon/mapgen';
import { MAPS_FOLDER, type MapScene, mapFileSchema } from '@dungeon/shared';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { BookMap, DrawnMap, MapWish } from '../db/store';
import { bookId, drawnId, paintedId } from '../db/store';
import { type Prepared, knownOf, sceneOf } from '../prepare/prepared';
import type { KnownOfMap } from './book-walls';
import { type Described, MapProblem, type MapData, readDrawnOn, readExport, readPicture, readSized } from './files';

export { MapProblem } from './files';

/** Maps in one answer. */
const PAGE = 25;
const MAX_FILES = 1_000;
const MAX_DEPTH = 4;
const MAX_ID = 200;
const EXPORTS = ['.dd2vtt', '.uvtt'];
const PICTURES = ['.png', '.jpg', '.jpeg', '.webp'];

/** Short, as most maps of a book have it. */
const LOOK_ONLY = 'only to look at: nobody can be put on it, move or fight there';

/** A map as the DM is told of it. */
export interface MapHit extends Described {
  /** By which it is named: the path of its file in the folder. */
  map: string;
  /** Not there if it is only to look at. */
  squares?: string;
  walls: boolean;
  /** How many feet a square is, where it is not the usual 5 or not known. */
  scale?: string;
  /** Its squares are on the picture already. */
  gridDrawn?: true;
  /** That nobody can be put on it, if that is so. */
  lookOnly?: string;
  /** What the buildings on it are, where nobody can go in. No map has it any more: it goes with the walls that the service made. */
  buildings?: string;
}

/** What the DM has to know of a map to use it. */
export type AboutMap = Pick<MapHit, 'scale' | 'lookOnly' | 'buildings'>;

export interface MapCheck {
  usable: number;
  problems: { file: string; problem: string }[];
}

/** What is kept with the name of a copy: the hash of the map of the book, and what only the DM may know of its scene. */
export interface OfBook {
  map: string;
  known: KnownOfMap;
}

/** Gives the name under which the copy of a picture is kept, the same for the same hash. */
export type NameFor = (hash: string, kind: string, book?: OfBook) => Promise<string>;

/** The maps wished for in one game. Their descriptions are in the database, and only that game's. */
export type PaintedSource = () => Promise<Pick<MapWish, 'name' | 'picture' | 'painted'>[]>;

/** The drawn maps of one game. */
export type DrawnSource = () => Promise<DrawnMap[]>;

/** The maps for players of the adventure that one game runs. */
export type BookSource = () => Promise<BookMap[]>;

/** Where the maps of one game come from. */
export interface GameMaps {
  painted?: PaintedSource | undefined;
  drawn?: DrawnSource | undefined;
  book?: BookSource | undefined;
  /** What the DM knows of a scene by the name of its file, if it is of a map of the book. */
  known?: ((file: string) => Promise<KnownOfMap | undefined>) | undefined;
}

/** A picture that is opened by its size in squares. */
interface Sized {
  hit: MapHit;
  path: string;
  columns: number;
  rows: number;
  feet?: number | undefined;
  /** It is only to look at. */
  picture?: boolean | undefined;
  /** What makes the picture anew if it cannot be used. */
  remedy: string;
  /** Of a map of the book that the user prepared, with its hash. */
  prepared?: { hash: string; map: Prepared } | undefined;
}

export interface Maps {
  search(query: string, page: number): Promise<{ maps: MapHit[]; total: number; pages: number }>;
  has(id: string): Promise<boolean>;
  /** Where the rooms of a drawn map are, by its id or the file of its picture. Nothing for other maps. */
  rooms(map: string): Promise<RoomsSummary | undefined>;
  /** Where the secret doors and the numbered rooms of a scene are, by the file of its picture, if it is of a map of the book that was prepared. */
  known(file: string): Promise<KnownOfMap | undefined>;
  /** How many feet a square is, whether it is only to look at, and what its buildings are, as far as there is something to say. */
  about(id: string): Promise<AboutMap>;
  /** Copies the picture into Foundry's data folder and gives what its scene is made of. Throws `MapProblem`. */
  scene(id: string, nameFor: NameFor): Promise<MapScene>;
  check(): Promise<MapCheck>;
}

export interface MapLibrary extends Maps {
  /** The library as one game has it: with the maps painted and drawn for it, and those of its book. */
  forGame(sources: GameMaps): Maps;
}

interface Found {
  id: string;
  path: string;
  sidecar?: { id: string; path: string } | undefined;
}

const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Every file of the folder, by its path in it. Links are not followed: they can lead anywhere. */
async function filesIn(root: string, under = '', depth = 0): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(join(root, under), { withFileTypes: true });
  } catch (error) {
    if (code(error) === 'ENOENT' && !under) return [];
    throw error;
  }
  const found: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const id = under ? `${under}/${entry.name}` : entry.name;
    if (entry.isFile()) found.push(id);
    else if (entry.isDirectory() && depth < MAX_DEPTH) found.push(...(await filesIn(root, id, depth + 1)));
  }
  return found;
}

export function createMaps({ folder, paintedFolder, bookFolder, keptFolder, foundryData, log = () => {} }: {
  folder: string;
  /** Where the painted maps are. */
  paintedFolder?: string | undefined;
  /** Where the copies of the pictures of the imported adventures are. */
  bookFolder?: string | undefined;
  /** Where `maps:collect` keeps the files of the tiles and sounds of prepared maps. */
  keptFolder?: string | undefined;
  /** The Foundry user data folder, the one that holds `Data` and `Config`. */
  foundryData?: string | undefined;
  log?: (message: string) => void;
}): MapLibrary {
  /** What a map was when last read, so that large files are read again only when they change. */
  const known = new Map<string, { stamp: string; result: MapHit | string }>();

  async function list(): Promise<{ maps: Found[]; other: MapCheck['problems'] }> {
    const all = (await filesIn(folder)).sort();
    const stem = (id: string) => id.slice(0, id.length - extname(id).length).toLowerCase();
    const sidecars = new Map(all.filter((id) => extname(id).toLowerCase() === '.json').map((id) => [stem(id), id]));
    const used = new Set<string>();
    const maps: Found[] = [];
    const other: MapCheck['problems'] = [];
    for (const id of all) {
      const extension = extname(id).toLowerCase();
      if (extension === '.json') continue;
      if (!EXPORTS.includes(extension) && !PICTURES.includes(extension)) other.push({ file: id, problem: 'is not a kind of file that is used' });
      else if (id.length > MAX_ID) other.push({ file: id, problem: 'has too long a name' });
      else if (maps.length >= MAX_FILES) other.push({ file: id, problem: `is left out: only ${MAX_FILES} maps are read` });
      else {
        const sidecar = sidecars.get(stem(id));
        if (sidecar) used.add(sidecar);
        maps.push({ id, path: join(folder, id), ...(sidecar && { sidecar: { id: sidecar, path: join(folder, sidecar) } }) });
      }
    }
    for (const id of sidecars.values()) if (!used.has(id)) other.push({ file: id, problem: 'has no map beside it' });
    return { maps, other };
  }

  function read({ id, path, sidecar }: Found): Promise<MapData> {
    if (EXPORTS.includes(extname(id).toLowerCase())) return readExport(path, sidecar?.path);
    if (sidecar) return readPicture(path, sidecar.path);
    const beside = `${id.slice(0, id.length - extname(id).length)}.json`.split('/').at(-1);
    throw new MapProblem(`needs ${beside} beside it, with its description, tags and size in squares`);
  }

  /** What is wrong with a map that could not be read. */
  const why = (error: unknown) => (error instanceof MapProblem ? error.message : `could not be read (${code(error) ?? 'unknown error'})`);

  async function about(found: Found): Promise<MapHit | string> {
    let stamp;
    try {
      const stamps = [found.path, found.sidecar?.path].map(async (path) => {
        if (!path) return '';
        const { mtimeMs, size } = await stat(path);
        return `${mtimeMs}:${size}`;
      });
      stamp = (await Promise.all(stamps)).join('|');
      const before = known.get(found.id);
      if (before?.stamp === stamp) return before.result;
      const { columns, rows, description, tags, scene } = await read(found);
      const result = { map: found.id, ...(description && { description }), ...(tags && { tags }), squares: `${columns} x ${rows}`, walls: scene.walls.length > 0 };
      known.set(found.id, { stamp, result });
      return result;
    } catch (error) {
      const result = why(error);
      // Only what is wrong with what is in the file holds until it changes. A disk that was busy may not be the next time.
      if (stamp && error instanceof MapProblem) known.set(found.id, { stamp, result });
      return result;
    }
  }

  /** For the DM: a folder that cannot be read costs it the maps, not the turn. */
  const listed = () =>
    list().catch((error: unknown) => {
      log(`The maps folder could not be read (${code(error) ?? 'unknown error'})`);
      return { maps: [], other: [] };
    });

  async function survey({ maps, other }: Awaited<ReturnType<typeof list>>): Promise<{ hits: MapHit[]; problems: MapCheck['problems'] }> {
    const hits: MapHit[] = [];
    const problems = [...other];
    // One at a time: the files are large.
    for (const found of maps) {
      const result = await about(found);
      if (typeof result === 'string') problems.push({ file: found.id, problem: result });
      else hits.push(result);
    }
    return { hits, problems: problems.sort((a, b) => a.file.localeCompare(b.file)) };
  }

  /**
   * Writes the picture under its name in Foundry's data folder, and nowhere else. A picture that is
   * made on demand is left as it is when it is there.
   */
  async function publish(file: string, picture: Buffer | (() => Promise<Buffer>)): Promise<void> {
    if (!foundryData) throw new MapProblem('FOUNDRY_DATA_PATH is not set in .env, so no map can be shown');
    const data = await stat(join(foundryData, 'Data')).catch(() => null);
    if (!data?.isDirectory()) throw new MapProblem('FOUNDRY_DATA_PATH is not a Foundry user data folder: it has no Data folder');
    const into = join(foundryData, 'Data', ...MAPS_FOLDER.split('/'));
    const target = join(into, file);
    const partial = join(into, `${randomUUID()}.tmp`);
    try {
      await mkdir(into, { recursive: true });
      const there = await stat(target).catch(() => null);
      if (there?.isFile() && (typeof picture === 'function' || there.size === picture.length)) return;
      const image = typeof picture === 'function' ? await picture() : picture;
      // Foundry never serves half a picture.
      await writeFile(partial, image);
      await rename(partial, target);
    } catch (error) {
      await rm(partial, { force: true }).catch(() => {});
      throw new MapProblem(`The map could not be copied into Foundry's data folder (${code(error) ?? 'unknown error'})`);
    }
  }

  /**
   * The scene without the tiles and sounds whose file is gone: a map is as good to play on without them. It is named as it is
   * then, so that it is another scene, and whole, once they are back.
   */
  async function withFiles(scene: MapData['scene']): Promise<MapData['scene']> {
    const { tiles = [], sounds = [], ...rest } = scene;
    if (!tiles.length && !sounds.length) return scene;
    const gone = new Set<string>();
    for (const file of new Set([...tiles, ...sounds].map((each) => each.file))) {
      if (!keptFolder || !(await stat(join(keptFolder, file)).catch(() => null))?.isFile()) gone.add(file);
    }
    if (!gone.size) return scene;
    log(`${gone.size} file${gone.size === 1 ? '' : 's'} of the tiles and sounds of a map ${gone.size === 1 ? 'is' : 'are'} gone, so it is shown without them. npm run maps:collect takes them anew`);
    const there = <Part extends { file: string }>(parts: Part[]) => parts.filter(({ file }) => !gone.has(file));
    const [withTiles, withSounds] = [there(tiles), there(sounds)];
    return { ...rest, ...(withTiles.length && { tiles: withTiles }), ...(withSounds.length && { sounds: withSounds }) };
  }

  /** Copies the files of its tiles and sounds into Foundry's data folder, and gives the scene with the names of the copies. */
  async function publishFiles({ tiles, sounds, ...scene }: MapData['scene'], nameFor: NameFor): Promise<MapData['scene']> {
    const names = new Map<string, string>();
    for (const file of new Set([...(tiles ?? []), ...(sounds ?? [])].map((each) => each.file))) {
      // With its kind: what is in a video and in a sound can be the same, and only one of them may be called so.
      const name = await nameFor(createHash('sha256').update(file).digest('hex'), extname(file).slice(1));
      await publish(name, () => readFile(join(keptFolder ?? '', file)));
      names.set(file, name);
    }
    const named = <Part extends { file: string }>(parts: Part[]) => parts.map((part) => ({ ...part, file: names.get(part.file) ?? '' }));
    return { ...scene, ...(tiles && { tiles: named(tiles) }), ...(sounds && { sounds: named(sounds) }) };
  }

  /** The painted maps of a game that have their file here. */
  async function paintedMaps(source: PaintedSource | undefined): Promise<Sized[]> {
    if (!source || !paintedFolder) return [];
    const found = [];
    for (const { name, picture, painted } of await source()) {
      // Only a name that the painting gave is made into a path.
      if (!painted || !mapFileSchema.safeParse(painted.file).success) continue;
      const path = join(paintedFolder, painted.file);
      if (!(await stat(path).catch(() => null))?.isFile()) continue;
      const { columns, rows } = painted;
      found.push({ path, columns, rows, remedy: 'npm run maps:check says why', hit: { map: paintedId(name), description: picture, tags: ['painted'], squares: `${columns} x ${rows}`, walls: false } });
    }
    return found;
  }

  /** The maps of the book that have their picture here. Those that the user prepared are for play, and all others only to look at. */
  async function bookMaps(source: BookSource | undefined): Promise<Sized[]> {
    if (!source || !bookFolder) return [];
    const pathOf = async (file: string | undefined) => {
      // Only a name that the command gave is made into a path.
      const path = file !== undefined && /^[a-f0-9]{64}\.(png|jpg|webp)$/.test(file) ? join(bookFolder, file) : undefined;
      return path && (await stat(path).catch(() => null))?.isFile() ? path : undefined;
    };
    const [forPlay, toLookAt]: [Sized[], (Sized & { hash: string })[]] = [[], []];
    const also = new Set<string>();
    for (const { hash, place, description, gridDrawn, shown, prepared } of await source()) {
      const about = { map: bookId(hash), description: [place, description].filter(Boolean).join('. '), tags: ['book'], ...(gridDrawn && { gridDrawn }) };
      const drawnOn = prepared && (await pathOf(prepared.file));
      if (prepared && drawnOn) {
        for (const version of prepared.also) also.add(version);
        const { known: { map: { columns, rows } }, scene: { feet = 5 } } = prepared;
        const drawn = gridDrawn && shown?.file === prepared.file ? shown.drawn : undefined;
        const scale = `${feet} feet a square${drawn ? `. Those drawn on it are ${drawn} feet, so each is ${drawn / feet} x ${drawn / feet} of them` : ''}`;
        forPlay.push({ path: drawnOn, columns, rows, prepared: { hash, map: prepared }, hit: { ...about, squares: `${columns} x ${rows}`, walls: true, scale }, remedy: 'npm run maps:collect takes it anew' });
        continue;
      }
      // One of an earlier version does not say what it is for, and its scale may be a guess. The next run of the command tells.
      const path = shown?.use && (await pathOf(shown.file));
      if (!path) continue;
      const { columns, rows, feet, drawn = feet, use } = shown;
      const scale = drawn !== null && (use === 'picture' || gridDrawn) ? { scale: `the squares drawn on it are ${drawn} feet` } : {};
      toLookAt.push({ hash, path, columns, rows, picture: true, hit: { ...about, walls: false, lookOnly: LOOK_ONLY, ...scale }, remedy: 'npm run adventure:maps makes it anew' });
    }
    // Those without a drawn grid look better.
    return [...forPlay, ...toLookAt.filter(({ hash }) => !also.has(hash)).sort((a, b) => Number(a.hit.gridDrawn ?? false) - Number(b.hit.gridDrawn ?? false))];
  }

  const drawnHit = ({ name, layout }: DrawnMap): MapHit => ({
    map: drawnId(name),
    description: `A drawn dungeon with the rooms ${layout.rooms.map(({ key }) => key).join(', ')}`,
    tags: ['drawn'],
    squares: `${layout.columns} x ${layout.rows}`,
    walls: true,
  });

  /** The library, with the maps of one game if it is given them. */
  function view({ painted: source, drawn: drawings, book, known: ofScene }: GameMaps = {}): Maps {
    const drawn = async () => (await drawings?.()) ?? [];
    const drawnById = async (id: string) => (await drawn()).find(({ name }) => drawnId(name) === id);

    async function showDrawn({ name, layout, seed }: DrawnMap): Promise<MapScene> {
      const file = `${name}.webp`;
      try {
        await publish(file, async () => (await draw(layout, seed)).image);
      } catch (error) {
        if (error instanceof MapProblem) log(`A map could not be shown. ${error.message}`);
        throw error;
      }
      return { file, ...toScene(layout) };
    }

    /** A map is only ever opened by an id that is in a listing: what the model gives is never made into a path. */
    async function find(id: string): Promise<{ open: () => Promise<MapData & { book?: OfBook }>; usable: () => Promise<boolean>; remedy: string } | undefined> {
      const sized = [...(await bookMaps(book)), ...(await paintedMaps(source))].find(({ hit }) => hit.map === id);
      if (sized) {
        const open = async () => {
          if (!sized.prepared) return readSized(sized.path, sized);
          const { hash, map } = sized.prepared;
          return { ...(await readDrawnOn(sized.path, sized, sceneOf(map))), book: { map: hash, known: knownOf(map) } };
        };
        return { open, remedy: sized.remedy, usable: () => open().then(() => true, () => false) };
      }
      const own = (await listed()).maps.find((found) => found.id === id);
      return own && { remedy: 'npm run maps:check says why', open: () => read(own), usable: async () => typeof (await about(own)) !== 'string' };
    }

    return {
      async search(query, page) {
        const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
        const score = ({ map, description = '', tags = [] }: MapHit) => {
          const text = [map, description, ...tags].join('\n').toLowerCase();
          return wanted.filter((word) => text.includes(word)).length;
        };
        // Those of the book first, as the sort keeps this order among equals.
        const all = [...(await bookMaps(book)).map(({ hit }) => hit), ...(await survey(await listed())).hits, ...(await paintedMaps(source)).map(({ hit }) => hit), ...(await drawn()).map(drawnHit)];
        const found = wanted.length ? all.map((hit) => ({ hit, score: score(hit) })).filter((each) => each.score).sort((a, b) => b.score - a.score).map(({ hit }) => hit) : all;
        return { maps: found.slice((page - 1) * PAGE, page * PAGE), total: found.length, pages: Math.max(1, Math.ceil(found.length / PAGE)) };
      },

      async rooms(map) {
        const found = (await drawn()).find(({ name }) => map === drawnId(name) || map === `${name}.webp`);
        return found && summarise(found.spec, found.layout);
      },

      known: (file) => ofScene?.(file) ?? Promise.resolve(undefined),

      async has(id) {
        if (await drawnById(id)) return true;
        const map = await find(id);
        return !!map && (await map.usable());
      },

      async about(id) {
        const { scale, lookOnly, buildings } = (await bookMaps(book)).find(({ hit }) => hit.map === id)?.hit ?? {};
        return { ...(scale && { scale }), ...(lookOnly && { lookOnly }), ...(buildings && { buildings }) };
      },

      async scene(id, nameFor) {
        const drawing = await drawnById(id);
        if (drawing) return showDrawn(drawing);
        const found = await find(id);
        if (!found) throw new MapProblem('There is no map with that id. Find one with search_maps');
        let map: Awaited<ReturnType<typeof found.open>>;
        try {
          map = await found.open();
        } catch (error) {
          log(`A map could not be shown: its file cannot be used. ${found.remedy}`);
          throw new MapProblem(`That map cannot be used: ${why(error)}`);
        }
        const { image, picture, book: ofBook } = map;
        const scene = await withFiles(map.scene);
        // The same map has the same name, and so its scene is made once. One that is changed gets another.
        const file = await nameFor(createHash('sha256').update(JSON.stringify(scene)).update(image).digest('hex'), picture.kind, ...(ofBook ? [ofBook] : []));
        try {
          await publish(file, image);
          return { file, ...(await publishFiles(scene, nameFor)) };
        } catch (error) {
          if (error instanceof MapProblem) log(`A map could not be shown. ${error.message}`);
          throw error;
        }
      },

      async check() {
        const { hits, problems } = await survey(await list());
        return { usable: hits.length, problems };
      },
    };
  }

  return { ...view(), forGame: view };
}

/** For a DM that was given no library. */
export const NO_MAPS: Maps = {
  search: () => Promise.resolve({ maps: [], total: 0, pages: 1 }),
  has: () => Promise.resolve(false),
  rooms: () => Promise.resolve(undefined),
  known: () => Promise.resolve(undefined),
  about: () => Promise.resolve({}),
  scene: () => Promise.reject(new MapProblem('There is no map library')),
  check: () => Promise.resolve({ usable: 0, problems: [] }),
};

/** For the user, who is also the player: file names and what is wrong with them, and nothing of what is in them. */
export function describeCheck({ usable, problems }: MapCheck): string {
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  // eslint-disable-next-line no-control-regex -- a file name is printed to a terminal
  const printed = (name: string) => name.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
  return [
    `${count(usable, 'map')} can be used.`,
    ...(problems.length ? [`${count(problems.length, 'problem')}:`, ...problems.map(({ file, problem }) => `  ${printed(file)}: ${problem}`)] : []),
  ].join('\n');
}
