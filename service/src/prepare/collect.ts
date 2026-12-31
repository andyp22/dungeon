/**
 * `npm run maps:collect`: reads the scenes that the user finished, checks them, and keeps those that are right for the
 * DM. Nothing in the world is changed. The user is also the player: maps are called by their number, rooms by their label.
 */
import { mapSceneSchema } from '@dungeon/shared';
import type { BookSection } from '../adventure/reading';
import type { MapRow } from '../adventure/versions';
import { readSized } from '../maps/files';
import { keepBackup } from './backup';
import { filesOf, linkRooms } from './book-link';
import { type Finding, checkScene, isProblem, wordsOf } from './findings';
import { type MadeFrom, drawnIn, madeFrom, readScene } from './from-foundry';
import type { Prepared } from './prepared';
import { roomsOf } from './rooms';
import { type Pages, namesOf } from './scene-name';
import { signInFor } from './sign-in';
import { type PrepareRun, type Work, copyOf, filesSaid, withWork } from './work';
import { PREPARE_WORLD, isPrepareWorldThere } from './world-folder';

/** A scene with all that Foundry has of it. */
interface Given {
  id: string;
  name: string;
  made: MadeFrom | undefined;
  data: object;
}

/**
 * The copy for players as it is now, if what was drawn fits on it: as large, in the same squares and cut in the same way.
 * Never the one that was drawn on if there is another since, as that may show a mark for the DM that was found later.
 */
async function copyFor({ pictures }: Pick<Work, 'pictures'>, row: MapRow | undefined, made: MadeFrom): Promise<string | undefined> {
  const { shown } = row ?? {};
  if (!row?.used || !row.isMap || !row.clean || shown?.use !== 'play') return undefined;
  const path = await copyOf(pictures, shown.file);
  if (!path) return undefined;
  const { scene } = await readSized(path, { ...shown, feet: 5, picture: undefined });
  const isFit = scene.width === made.width && scene.height === made.height && scene.gridSize === made.gridSize && shown.crop.join() === made.crop.join();
  return isFit ? shown.file : undefined;
}

/** What is to be said of a finished scene, and what is kept of it if nothing is wrong. */
export function checkMap({ data, made }: { data: object; made: MadeFrom }, { file, also, pages, sections, lastPages }: {
  /** The copy for players. */
  file: string;
  also: string[];
  pages: Pages | undefined;
  sections: readonly BookSection[];
  /** By the hash of the file. */
  lastPages: ReadonlyMap<string, number>;
}): { findings: Finding[]; prepared?: Prepared } {
  const read = readScene(data);
  if (!read) return { findings: [{ kind: 'odd' }] };
  const first = checkScene(read.found, { ...made, file: made.picture });
  // Of other squares, or far too much, the rest would say nothing.
  if (first.some(isProblem)) return { findings: first };

  const drawn = drawnIn(read);
  const { width, height, gridSize } = drawn.scene;
  const rooms = roomsOf({ width, height, gridSize, walls: drawn.drawn, labels: drawn.labels });
  const chosen = pages && filesOf(sections).find(({ number, role }) => (pages.file === undefined ? role === 'book' : number === pages.file));
  const last = chosen && lastPages.get(chosen.file);
  const link = pages && linkRooms(sections, pages, rooms.map.rooms.map(({ label }) => label), last === undefined ? {} : { pages: last });
  const findings = [...first, ...drawn.findings, ...rooms.findings, ...(link?.findings ?? [])];
  if (findings.some(isProblem)) return { findings };
  if (!mapSceneSchema.safeParse({ ...drawn.scene, file: `${'0'.repeat(32)}.png` }).success) return { findings: [{ kind: 'odd' }, ...findings] };
  return {
    findings,
    prepared: {
      file,
      also,
      scene: drawn.scene,
      known: {
        secretDoors: drawn.secretDoors.map(({ locked, ...door }) => ({ ...door, ...(locked && { locked }) })),
        map: rooms.map,
        ...(pages && link?.file && { book: { file: link.file, from: pages.from, to: pages.to } }),
      },
    },
  };
}

/** Of each scene on which something is drawn, whether or not it is finished. */
async function backUp({ kept, log, fail }: Work, scenes: readonly Given[]): Promise<number> {
  let failures = 0;
  const named = new Set<number>();
  // The older of two of one map has its number alone, so that the names stay what they are.
  const createdAt = ({ data }: Given) => (data as { _stats?: { createdTime?: number | null } })._stats?.createdTime ?? 0;
  for (const { id, made, data } of [...scenes].sort((a, b) => createdAt(a) - createdAt(b))) {
    if (!made) continue;
    const name = `map-${made.map}${named.has(made.map) ? `-${id}` : ''}`;
    named.add(made.map);
    try {
      if ((await keepBackup({ folder: kept, name, scene: data })) === 'much less') log(`Map ${made.map}: much less is drawn on it than at the last run. If that was no intention, the backup from before is in data/prepared-maps/, with its date. The README says how to get a scene back.`);
    } catch {
      failures++;
      fail(`Map ${made.map}: its backup could not be written. Is the disk full?`);
    }
  }
  return failures;
}

async function collect(work: Work): Promise<number> {
  const { asked, folders, adventure, store, rows, files, signal, log } = work;
  if (!isPrepareWorldThere(folders)) throw new Error(`There is no world "${PREPARE_WORLD.title}" yet. Make it with npm run maps:prepare.`);
  const signIn = await signInFor(work.kept, true);
  if (!signIn.ready) throw new Error('The world with the maps was not finished. Run npm run maps:prepare again.');

  log('Starting Foundry on the world with the maps. This takes a minute or two.');
  const world = await work.open(folders, signIn, signal);
  const all: Given[] = [];
  try {
    for (const { id } of await world.scenes()) {
      signal?.throwIfAborted();
      const data = await world.read(id);
      const name = (data as { name?: unknown } | null)?.name;
      if (data && typeof name === 'string') all.push({ id, name, made: madeFrom(data), data });
    }
  } finally {
    await world.close();
  }
  let failures = await backUp(work, all);

  const byHash = new Map(rows.map((row) => [row.hash, row]));
  const isTheirs = ({ made }: Given) => made !== undefined && !byHash.has(made.hash);
  const theirs = all.filter(isTheirs).length;
  const names = namesOf(all.filter((scene) => !isTheirs(scene)));
  const isAsked = (map: number | undefined) => map === undefined || !asked.numbers || asked.numbers.includes(map);
  const before = await store.prepared(adventure);
  const sections = await work.sections();
  const lastPages = new Map(files.map(({ hash, pages }) => [hash, pages]));
  const withScene = new Set(all.flatMap(({ made }) => made?.hash ?? []));
  let isFileUnknown = false;
  let taken = 0;
  const refused = new Set<number | undefined>();
  const say = (map: number | undefined, findings: readonly Finding[]) => {
    for (const finding of [...findings].sort((a, b) => Number(isProblem(b)) - Number(isProblem(a)))) log(wordsOf(map, finding));
    isFileUnknown ||= findings.some(({ kind }) => kind === 'no file');
  };
  const refuse = (map: number | undefined, hashes: readonly (string | undefined)[], findings: readonly Finding[]) => {
    refused.add(map);
    say(map, findings);
    if (map !== undefined) log(`Map ${map}: not taken until this is put right.${hashes.some((hash) => hash !== undefined && before.has(hash)) ? ' What was taken of it before stays.' : ''}`);
  };
  const hashesOf = (map: number | undefined) => all.filter(({ made }) => made?.map === map).map(({ made }) => made?.hash);

  for (const { map, finding } of names.problems) if (isAsked(map)) refuse(map, hashesOf(map), [finding]);
  for (const { scene, map, pages } of [...names.finished].sort((a, b) => a.map - b.map)) {
    if (!isAsked(map)) continue;
    signal?.throwIfAborted();
    const { made, data } = scene;
    if (made?.map !== map) {
      refuse(map, hashesOf(map), [{ kind: 'other scene', ...(made && { made: made.map }) }]);
      continue;
    }
    const file = await copyFor(work, byHash.get(made.hash), made);
    if (!file) {
      refuse(map, [made.hash], [{ kind: 'no copy' }]);
      continue;
    }
    // A version that has a scene of its own is a map of its own.
    const also = made.also.filter((hash) => byHash.has(hash) && !withScene.has(hash));
    const { findings, prepared } = checkMap({ data, made }, { file, also, pages, sections, lastPages });
    if (!prepared) {
      refuse(map, [made.hash], findings);
      continue;
    }
    if (!(await store.savePrepared(adventure, made.hash, prepared))) {
      refuse(map, [made.hash], [{ kind: 'changed' }]);
      continue;
    }
    taken++;
    const count = prepared.known.map.rooms.length;
    log(`Map ${map}: taken, with ${count} room${count === 1 ? '' : 's'}.`);
    say(map, findings);
  }

  const open = names.open.filter((map) => isAsked(map) && !refused.has(map));
  for (const map of open) if (hashesOf(map).some((hash) => hash !== undefined && before.has(hash))) log(`Map ${map}: its scene is not marked as finished any more. What was taken of it before stays.`);
  const isKnown = new Set([...names.finished.map(({ map }) => map), ...names.open, ...names.problems.map(({ map }) => map)]);
  for (const map of asked.numbers ?? []) {
    if (isKnown.has(map)) continue;
    failures++;
    log(`Map ${map}: it has no scene. npm run maps:prepare makes one.`);
  }
  if (isFileUnknown) for (const line of ['The files are:', ...filesSaid(sections, files)]) log(line);
  if (theirs) log(`${theirs} scene${theirs === 1 ? ' is' : 's are'} of other adventures and ${theirs === 1 ? 'was' : 'were'} only backed up.`);
  log(`${taken} map${taken === 1 ? '' : 's'} taken, ${refused.size} not taken, ${open.length} not finished.`);
  return refused.size || failures ? 1 : 0;
}

export const runCollect = (given: PrepareRun): Promise<number> => withWork('maps:collect', given, collect);
