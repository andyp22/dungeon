/** The maps the user supplies, in one folder, and how one gets into Foundry. */
import { MAPS_FOLDER, type MapScene } from '@dungeon/shared';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { type Described, MapProblem, type MapData, readExport, readPicture } from './files';

export { MapProblem } from './files';

/** Maps in one answer. */
const PAGE = 25;
const MAX_FILES = 1_000;
const MAX_DEPTH = 4;
const MAX_ID = 200;
const EXPORTS = ['.dd2vtt', '.uvtt'];
const PICTURES = ['.png', '.jpg', '.jpeg', '.webp'];

/** A map as the DM is told of it. */
export interface MapHit extends Described {
  /** By which it is named: the path of its file in the folder. */
  map: string;
  squares: string;
  walls: boolean;
}

export interface MapCheck {
  usable: number;
  problems: { file: string; problem: string }[];
}

/** Gives the name under which the copy of a picture is kept, the same for the same hash. */
export type NameFor = (hash: string, kind: string) => Promise<string>;

export interface Maps {
  search(query: string, page: number): Promise<{ maps: MapHit[]; total: number; pages: number }>;
  has(id: string): Promise<boolean>;
  /** Copies the picture into Foundry's data folder and gives what its scene is made of. Throws `MapProblem`. */
  scene(id: string, nameFor: NameFor): Promise<MapScene>;
  check(): Promise<MapCheck>;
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

export function createMaps({ folder, foundryData, log = () => {} }: {
  folder: string;
  /** The Foundry user data folder, the one that holds `Data` and `Config`. */
  foundryData?: string | undefined;
  log?: (message: string) => void;
}): Maps {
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

  /** A map is only ever opened by an id that is in the listing: what the model gives is never made into a path. */
  const find = async (id: string) => (await listed()).maps.find((found) => found.id === id);

  /** Writes the picture under its name in Foundry's data folder, and nowhere else. */
  async function publish(file: string, image: Buffer): Promise<void> {
    if (!foundryData) throw new MapProblem('FOUNDRY_DATA_PATH is not set in .env, so no map can be shown');
    const data = await stat(join(foundryData, 'Data')).catch(() => null);
    if (!data?.isDirectory()) throw new MapProblem('FOUNDRY_DATA_PATH is not a Foundry user data folder: it has no Data folder');
    const into = join(foundryData, 'Data', ...MAPS_FOLDER.split('/'));
    const target = join(into, file);
    const partial = join(into, `${randomUUID()}.tmp`);
    try {
      await mkdir(into, { recursive: true });
      const there = await stat(target).catch(() => null);
      if (there?.isFile() && there.size === image.length) return;
      // Foundry never serves half a picture.
      await writeFile(partial, image);
      await rename(partial, target);
    } catch (error) {
      await rm(partial, { force: true }).catch(() => {});
      throw new MapProblem(`The map could not be copied into Foundry's data folder (${code(error) ?? 'unknown error'})`);
    }
  }

  return {
    async search(query, page) {
      const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
      const score = ({ map, description = '', tags = [] }: MapHit) => {
        const text = [map, description, ...tags].join('\n').toLowerCase();
        return wanted.filter((word) => text.includes(word)).length;
      };
      const all = (await survey(await listed())).hits;
      const found = wanted.length ? all.map((hit) => ({ hit, score: score(hit) })).filter((each) => each.score).sort((a, b) => b.score - a.score).map(({ hit }) => hit) : all;
      return { maps: found.slice((page - 1) * PAGE, page * PAGE), total: found.length, pages: Math.max(1, Math.ceil(found.length / PAGE)) };
    },

    async has(id) {
      const found = await find(id);
      return !!found && typeof (await about(found)) !== 'string';
    },

    async scene(id, nameFor) {
      const found = await find(id);
      if (!found) throw new MapProblem('There is no map with that id. Find one with search_maps');
      let map: MapData;
      try {
        map = await read(found);
      } catch (error) {
        log('A map could not be shown: its file cannot be used. npm run maps:check says why');
        throw new MapProblem(`That map cannot be used: ${why(error)}`);
      }
      const { image, picture, scene } = map;
      // The same map has the same name, and so its scene is made once. One that is changed gets another.
      const file = await nameFor(createHash('sha256').update(JSON.stringify(scene)).update(image).digest('hex'), picture.kind);
      try {
        await publish(file, image);
      } catch (error) {
        if (error instanceof MapProblem) log(`A map could not be shown. ${error.message}`);
        throw error;
      }
      return { file, ...scene };
    },

    async check() {
      const { hits, problems } = await survey(await list());
      return { usable: hits.length, problems };
    },
  };
}

/** For a DM that was given no library. */
export const NO_MAPS: Maps = {
  search: () => Promise.resolve({ maps: [], total: 0, pages: 1 }),
  has: () => Promise.resolve(false),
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
