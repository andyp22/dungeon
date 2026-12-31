/**
 * `npm run maps:prepare`: puts maps of a book as scenes into the world in which the user draws walls, doors, lights and
 * labels on them. What is in that world stays as it is, whatever happens here: scenes are only ever added.
 */
import { createHmac } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { kindOf } from '../adventure/failure';
import { type MapRow, isMarked, versionsOf } from '../adventure/versions';
import { describeError } from '../db/errors';
import { readSized } from '../maps/files';
import { pictureOf } from '../maps/picture';
import { whyNot } from '../review/review';
import { type MadeFrom, madeFrom } from './from-foundry';
import { writeWhole } from './kept';
import { type Layer, findFolder, openOriginals } from './originals';
import { type SignIn, madeBefore, signInFor } from './sign-in';
import { clearestOf, familyOf } from './versions-of-one';
import { type PrepareRun, type Work, copyOf, filesSaid, withWork } from './work';
import { PICTURES, PREPARE_WORLD, isPrepareWorldThere, makePrepareWorld } from './world-folder';

const FEET = 5;
const listed = (numbers: readonly number[]) => (numbers.length < 2 ? numbers.join() : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`);

/** Why a map cannot be prepared, or nothing. It says nothing of what is on it. */
async function whyLeftOut(row: MapRow | undefined, pictures: string): Promise<string | undefined> {
  if (!row?.used || !row.isMap || !row.clean || !row.shown?.use) return whyNot(row);
  if (row.shown.use === 'picture') return 'it is only to look at, as it has no scale for play';
  if (row.shown.feet !== FEET) return `its squares are ${row.shown.feet} feet, and only maps with squares of ${FEET} feet can be prepared`;
  return (await copyOf(pictures, row.shown.file)) ? undefined : whyNot(row);
}

/** What is said of the original that lies over a map, if it is not simply its own. */
function withWhat(layer: Layer | 'missing' | undefined, numberOf: (hash: string) => number): string {
  if (layer === 'missing') return ', without its original: that is not in the folder of the adventure, or could not be read';
  if (!layer) return ', without an original: the adventure has no picture of this map with numbers on it. Take the numbers from the text of the book, or use words as labels';
  return layer.isSure ? '' : `, with the original of map ${numberOf(layer.of)}, which looks like the same map: check that it lies right`;
}

/** Writes a picture into the folder of the world, under a name that is the same for the same picture and says nothing. Gives it as Foundry is told of it. */
async function publish({ folders }: Work, { names }: SignIn, content: Buffer, kind: string): Promise<string> {
  const file = `${createHmac('sha256', names).update(content).digest('hex').slice(0, 32)}.${kind}`;
  const into = join(folders.dataPath, 'Data', ...PICTURES.split('/'));
  await mkdir(into, { recursive: true });
  if ((await stat(join(into, file)).catch(() => null))?.size !== content.length) await writeWhole(join(into, file), content);
  return `${PICTURES}/${file}`;
}

async function prepare(work: Work): Promise<number> {
  const { asked, folders, rows, numbers, files, signal, log, fail, kept, pictures } = work;
  const isThere = isPrepareWorldThere(folders);
  const numberOf = (row: MapRow) => numbers.get(row.hash)!;
  const byNumber = new Map(rows.map((row) => [numberOf(row), row]));

  const playable: MapRow[] = [];
  let problems = 0;
  for (const row of rows) if ((await whyLeftOut(row, pictures)) === undefined) playable.push(row);
  const wanted = asked.numbers ? asked.numbers.flatMap((number) => playable.filter((row) => numberOf(row) === number)) : playable;
  for (const number of asked.numbers ?? []) {
    const why = await whyLeftOut(byNumber.get(number), pictures);
    if (why === undefined) continue;
    problems++;
    log(`Map ${number}: left out: ${why}.`);
  }
  if (!wanted.length) {
    fail('There is no map to prepare.');
    return 1;
  }

  const folder = asked.folder ? resolve(work.cwd, asked.folder) : await findFolder(join(work.repository, 'reference'), files);
  if (!folder || !(await stat(folder).catch(() => null))?.isDirectory()) {
    fail(asked.folder ? 'There is no such folder.' : 'The folder of the adventure was not found under reference/. Give it at the end of the command, as for npm run adventure:maps.');
    return 1;
  }

  const originals = openOriginals({
    folder, cache: kept,
    failed: (what, error) => {
      problems++;
      fail(`${what} (${kindOf(error)}).`);
    },
  });
  try {
    const marked = rows.filter((row) => row.isMap && row.used && isMarked(row));
    const { missing } = await originals.locate([...new Set([...playable, ...marked])], () => log('Looking for the original pictures in the PDF files. For a large book this takes some minutes, but only the first time.'));
    if (missing.length) log(`Not found in the folder of the adventure: ${missing.length} original${missing.length === 1 ? '' : 's'}. Their maps are made all the same.`);
    log('Comparing the maps, to find those that are there more than once. The first time this can take some minutes.');
    /** The versions of each map. */
    const families: MapRow[][] = [];
    for (const row of wanted) {
      signal?.throwIfAborted();
      if (!families.some((family) => family.includes(row))) families.push(await familyOf(row, playable, originals.isSame));
    }
    const fineness = new Map<string, number>();
    for (const row of families.flat()) {
      const { width = 0 } = pictureOf(await readFile((await copyOf(pictures, row.shown!.file))!)) ?? {};
      fineness.set(row.hash, width / row.shown!.columns);
    }
    signal?.throwIfAborted();

    const signIn = await signInFor(kept, isThere);
    const record = await madeBefore(kept, isThere);
    if (!isThere) {
      await record.add([]);
      makePrepareWorld(folders);
    }
    log('Starting Foundry on the world with the maps. This takes a minute or two.');
    const world = await work.open(folders, signIn, signal);
    let made = 0;
    try {
      try {
        await world.addButton();
      } catch (error) {
        problems++;
        fail(`The button that shows the originals could not be made: ${describeError(error).split('\n')[0]!}. Run this command again.`);
      }
      const there = new Map((await world.scenes()).flatMap((scene) => {
        const from = madeFrom(scene);
        return from ? [[from.hash, from.map] as const] : [];
      }));
      await record.add([...there.keys()]);
      for (const family of families) {
        signal?.throwIfAborted();
        const askedFor = family.filter((row) => wanted.includes(row));
        const isAskedFor = (number: number) => asked.numbers?.includes(number);
        const scene = family.find(({ hash }) => there.has(hash));
        if (scene) {
          const number = there.get(scene.hash)!;
          for (const row of asked.numbers ? askedFor : [scene]) log(`Map ${numberOf(row)}: already there${row === scene ? '' : ` as map ${number}, as both are surely the same`}.`);
          continue;
        }
        const row = clearestOf(family, ({ hash }) => fineness.get(hash)!);
        const number = numberOf(row);
        if (!asked.numbers && family.some(({ hash }) => record.has(hash))) {
          log(`Map ${number}: you deleted its scene, so it was not made again. To have it back, add --maps=${number}.`);
          continue;
        }
        for (const other of askedFor) if (other !== row && isAskedFor(numberOf(other))) log(`Map ${numberOf(other)}: map ${number} stands for it, as both are surely the same.`);
        try {
          const { file, crop } = row.shown!;
          const copy = (await copyOf(pictures, file))!;
          const { image, scene: { width, height, gridSize } } = await readSized(copy, { ...row.shown!, feet: FEET, picture: undefined });
          const found = await originals.layerFor(row, [...new Set([...family, ...marked])]);
          const layer = typeof found === 'object' ? found : undefined;
          const from: MadeFrom = {
            map: number, hash: row.hash, also: family.flatMap(({ hash }) => (hash === row.hash ? [] : [hash])), file, width, height, gridSize, crop,
            picture: await publish(work, signIn, image, extname(file).slice(1)),
          };
          const original = layer && (await publish(work, signIn, await layer.canvas.encode('webp', 92), 'webp'));
          signal?.throwIfAborted();
          await world.add(from, original);
          await record.add([row.hash]);
          made++;
          const others = family.filter((other) => other !== row && !isAskedFor(numberOf(other))).map(numberOf);
          log(`Map ${number}: made${withWhat(found, (hash) => numbers.get(hash)!)}.${others.length ? ` It also stands for ${listed(others)}, which ${others.length === 1 ? 'is' : 'are'} surely the same.` : ''}`);
        } catch (error) {
          signal?.throwIfAborted();
          problems++;
          log(`Map ${number}: could not be made: ${describeError(error).split('\n')[0]!}`);
        }
      }
    } finally {
      await world.close();
    }

    const alone = families.map((family) => family.find(({ hash }) => record.has(hash)) ?? clearestOf(family, ({ hash }) => fineness.get(hash)!));
    const relatives = families.flat();
    for (const group of versionsOf([...alone, ...playable.filter((row) => !relatives.includes(row))])) {
      if (group.length < 2 || !group.some((row) => alone.includes(row))) continue;
      log(`Maps ${listed(group.map(numberOf))} look alike, but may not be the same, so each counts as a map of its own. If one of them is enough, you need not prepare the others.`);
    }
    log(`${made} new scene${made === 1 ? '' : 's'}. Now start Foundry, open the world "${PREPARE_WORLD.title}" and sign in as ${signIn.you.user}. The password is in data/prepared-maps/sign-in.json. Key 1 there shows the original of a map, and hides it again.`);
    const said = filesSaid(await work.sections(), files);
    if (said.length) for (const line of ['For the pages in the names of the scenes, the files are:', ...said]) log(line);
    log('When you have finished some, close Foundry and run npm run maps:collect. The README has a guide.');
    return problems ? 1 : 0;
  } finally {
    await originals.close();
  }
}

export const runPrepare = (given: PrepareRun): Promise<number> => withWork('maps:prepare', given, prepare);
