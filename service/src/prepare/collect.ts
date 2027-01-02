/**
 * `npm run maps:collect`: reads the scenes that the user finished, checks them, and keeps those that are right for the
 * DM. Nothing in the world is changed. The user is also the player: maps are called by their number, rooms by their label.
 */
import { join } from 'node:path';
import type { BookSection } from '../adventure/reading';
import type { MapRow } from '../adventure/versions';
import { preparedSceneSchema, readSized } from '../maps/files';
import { keepBackup } from './backup';
import { filesOf, linkRooms, mayShare } from './book-link';
import { type Finding, checkScene, isProblem, wordsOf } from './findings';
import { type MadeFrom, type NoteTexts, drawnIn, madeFrom, readScene } from './from-foundry';
import { readName, startOf } from './places';
import type { Prepared } from './prepared';
import { roomsOf } from './rooms';
import { type Pages, namesOf } from './scene-name';
import { signInFor } from './sign-in';
import { type Found, clearFiles, keepFiles, remarksOf } from './tiles-sounds';
import { type PrepareRun, type Work, copyOf, filesSaid, withWork } from './work';
import { PREPARE_WORLD, isPrepareWorldThere } from './world-folder';

/** A scene with all that Foundry has of it. */
interface Given {
  id: string;
  name: string;
  made: MadeFrom | undefined;
  data: object;
  /** What the journal has for its notes. */
  notes: NoteTexts;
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

/** What is to be said of a finished scene, and what is kept of it if nothing is wrong. Its tiles and sounds come to that once their files are kept. */
export function checkMap({ data, made, notes = {} }: { data: object; made: MadeFrom; notes?: NoteTexts }, { file, also, pages, sections, lastPages }: {
  /** The copy for players. */
  file: string;
  also: string[];
  pages: Pages | undefined;
  sections: readonly BookSection[];
  /** By the hash of the file. */
  lastPages: ReadonlyMap<string, number>;
}): { findings: Finding[]; kept?: { prepared: Prepared; forPlayers: Found } } {
  const read = readScene(data);
  if (!read) return { findings: [{ kind: 'odd' }] };
  const first = checkScene(read.found, { ...made, file: made.picture });
  // Of other squares, or far too much, the rest would say nothing.
  if (first.some(isProblem)) return { findings: first };

  const drawn = drawnIn(read, notes);
  const { width, height, gridSize } = drawn.scene;
  const rooms = roomsOf({ width, height, gridSize, walls: drawn.drawn, labels: drawn.labels });
  const begins = startOf(rooms.map, drawn.places, rooms.floor);
  const labels = rooms.map.rooms.map(({ label }) => label);
  const unclear = drawn.places.filter(({ name }) => readName(name, labels).several).map(({ name }) => name);
  const map = { ...rooms.map, ...(begins.start && { start: begins.start }) };
  const chosen = pages && filesOf(sections).find(({ number, role }) => (pages.file === undefined ? role === 'book' : number === pages.file));
  const last = chosen && lastPages.get(chosen.file);
  const link = pages && linkRooms(sections, pages, labels, last === undefined ? {} : { pages: last });
  const findings = [...first, ...drawn.findings, ...rooms.findings, ...begins.findings, ...(unclear.length ? [{ kind: 'several ways', names: unclear } as const] : []), ...(link?.findings ?? [])];
  if (findings.some(isProblem)) return { findings };
  if (!preparedSceneSchema.safeParse(drawn.scene).success) return { findings: [{ kind: 'odd' }, ...findings] };
  return {
    findings,
    kept: {
      forPlayers: drawn.forPlayers,
      prepared: {
        file,
        also,
        scene: drawn.scene,
        known: {
          secretDoors: drawn.secretDoors.map(({ locked, ...door }) => ({ ...door, ...(locked && { locked }) })),
          map,
          ...(drawn.places.length && { places: drawn.places.map(({ name, squares, text }) => ({ name, squares, ...(text && { text }) })) }),
          ...(pages && link?.file && { book: { file: link.file, from: pages.from, to: pages.to } }),
        },
      },
    },
  };
}

/** Those without the numbers that another map has, or to which one of its own places leads. */
function withoutOthers(findings: readonly Finding[], { known }: Prepared, others: readonly Prepared[], sections: readonly BookSection[]): Finding[] {
  const { book } = known;
  if (!book) return [...findings];
  const labels = known.map.rooms.map(({ label }) => label);
  const elsewhere = [
    ...others.filter((other) => mayShare(book, other.known.book)).flatMap((other) => other.known.map.rooms.map(({ label }) => label)),
    ...(known.places ?? []).flatMap(({ name }) => readName(name, labels).to ?? []),
  ];
  const isOfNumbers = ({ kind }: Finding) => kind === 'not labelled';
  // That the pages are there is known by now.
  return [...findings.filter((finding) => !isOfNumbers(finding)), ...linkRooms(sections, book, labels, { pages: book.to, elsewhere }).findings.filter(isOfNumbers)];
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
      const { scene: data, notes = {} } = (await world.read(id)) ?? {};
      const name = (data as { name?: unknown } | undefined)?.name;
      if (data && typeof name === 'string') all.push({ id, name, made: madeFrom(data), data, notes });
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
  const checked: { map: number; hash: string; findings: Finding[]; prepared: Prepared; forPlayers: Found }[] = [];
  for (const { scene, map, pages } of [...names.finished].sort((a, b) => a.map - b.map)) {
    if (!isAsked(map)) continue;
    signal?.throwIfAborted();
    const { made, data, notes } = scene;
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
    const { findings, kept } = checkMap({ data, made, notes }, { file, also, pages, sections, lastPages });
    if (kept) checked.push({ map, hash: made.hash, findings, ...kept });
    else refuse(map, [made.hash], findings);
  }
  // Only now is it known which numbers are on the other maps.
  const now = new Map([...before, ...checked.map(({ hash, prepared }) => [hash, prepared] as const)]);
  const keptFiles = join(work.kept, 'files');
  for (const { map, hash, findings, prepared, forPlayers } of checked) {
    signal?.throwIfAborted();
    const copied = await keepFiles(forPlayers, { ...folders, folder: keptFiles }).catch(() => undefined);
    if (!copied) {
      refuse(map, [hash], [{ kind: 'not copied' }]);
      continue;
    }
    const { leftOut, ...tilesAndSounds } = copied;
    if (!(await store.savePrepared(adventure, hash, { ...prepared, scene: { ...prepared.scene, ...tilesAndSounds } }))) {
      refuse(map, [hash], [{ kind: 'changed' }]);
      continue;
    }
    taken++;
    const count = prepared.known.map.rooms.length;
    log(`Map ${map}: taken, with ${count} room${count === 1 ? '' : 's'}.`);
    say(map, [...withoutOthers(findings, prepared, [...now].flatMap(([other, its]) => (other === hash ? [] : [its])), sections), ...remarksOf(leftOut)]);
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
  if (refused.size || failures) return 1;
  // All is taken by now: what cannot be tidied up waits for the next run.
  if (taken) await work.filesInUse().then((used) => clearFiles(keptFiles, used)).catch(() => {});
  return 0;
}

export const runCollect = (given: PrepareRun): Promise<number> => withWork('maps:collect', given, collect);
