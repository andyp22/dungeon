import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODULE_ID } from '@dungeon/shared';
import { loadImage } from '@napi-rs/canvas';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { decode, working } from '../src/adventure/picture';
import { hashOf } from '../src/adventure/scan';
import { NO_MARKS, testMap, testPlan, testRow } from '../src/adventure/test-map';
import type { MapRow } from '../src/adventure/versions';
import { loadTestDatabaseUrl } from '../src/config';
import { adventureStore } from '../src/db/adventures';
import { holdAlone } from '../src/db/lock';
import { migrateDatabase } from '../src/db/migrate';
import { type MadeFrom, type NoteTexts, madeFrom } from '../src/prepare/from-foundry';
import { sceneData } from '../src/prepare/in-page';
import { runCollect } from '../src/prepare/collect';
import { runPrepare } from '../src/prepare/run';
import { PREPARE_LOCK, type PrepareRun } from '../src/prepare/work';
import { openEmptyTestDatabase } from './database';

vi.setConfig({ testTimeout: 60_000 });

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let root: string;
let folder: string;
let world: string;
let kept: string;
beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());

/** What the journal has for the notes of any scene. */
let journal: NoteTexts = {};
type Scene = Record<string, unknown> & { _id: string; name: string; walls: object[]; lights: object[]; drawings: object[]; tiles: object[] };
/** What the world holds. It outlives each run, as that of Foundry does. */
let scenes: Scene[];
const store = () => adventureStore(connection.db);
const adventure = async () => (await store().find('SECRET Tale'))!;

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const BOOK = Buffer.from('book');
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'prepare-'));
  folder = join(root, 'repository', 'reference', 'SECRET folder');
  kept = join(root, 'repository', 'data', 'prepared-maps');
  world = join(root, 'UserData', 'Data', 'worlds', 'maps-prepare');
  for (const path of [folder, join(root, 'copies'), join(root, 'app'), join(root, 'UserData', 'Data', 'worlds', 'mine'), join(root, 'UserData', 'Data', 'systems', 'dnd5e')]) mkdirSync(path, { recursive: true });
  writeFileSync(join(root, 'UserData', 'Data', 'systems', 'dnd5e', 'system.json'), '{"version":"5.2.5"}');
  writeFileSync(join(root, 'app', 'package.json'), '{"release":{"generation":13,"build":351}}');
  writeFileSync(join(folder, 'book.pdf'), BOOK);
  scenes = [];
  journal = {};
  await connection.db.execute(sql`truncate adventures cascade`);
  await store().replace('SECRET Tale', [
    {
      path: 'book.pdf', hash: hashOf(BOOK), pages: 9, role: 'book',
      sections: [{ title: 'SECRET Cellar', above: [], also: [], page: 3, lastPage: 5, text: 'SECRET Cellar\n1. The SECRET Hall\nIt is cold and dark in here.\n2. The SECRET Shrine\nThere is an altar.' }],
    },
  ]);
});
afterEach(() => rmSync(root, { recursive: true }));

/** A map as `adventure:maps` leaves it. Gives its number. */
async function put(name: string, bytes: Buffer, more: Partial<MapRow> = {}): Promise<number> {
  const hash = hashOf(bytes);
  writeFileSync(join(folder, name), bytes);
  const { measured } = working(await decode(bytes), null);
  const shown = more.shown === undefined ? { file: `${hash}.png`, columns: 20, rows: (20 * measured.height) / measured.width, feet: 5, use: 'play' as const, crop: [0, 0] as [number, number] } : more.shown;
  if (shown) writeFileSync(join(root, 'copies', shown.file), bytes);
  await store().saveMap(await adventure(), testRow(hash, { ...measured, gridDrawn: false, clean: true, place: 'SECRET place', description: 'SECRET words', ...more, shown }));
  return (await store().numbers(await adventure())).get(hash)!;
}
const MARKED = { marks: [{ ...NO_MARKS, circles: [{ x: 500, y: 500, radius: 15 }] }] };

interface How {
  isOpen?: boolean;
  fails?: number;
  /** After so many scenes. */
  stops?: number;
  openFails?: boolean;
  buttonFails?: boolean;
  /** What happens while Foundry runs. */
  meanwhile?: () => Promise<void>;
  env?: Record<string, string>;
}
async function run(command: typeof runPrepare, argv: string[], { isOpen, fails, stops, openFails, buttonFails, meanwhile, env = {} }: How = {}) {
  const lines: string[] = [];
  const done: string[] = [];
  const stop = new AbortController();
  let made = 0;
  const given: PrepareRun = {
    argv,
    env: { DATABASE_URL: loadTestDatabaseUrl(process.env), FOUNDRY_APP_PATH: join(root, 'app'), FOUNDRY_DATA_PATH: join(root, 'UserData'), ...env },
    cwd: root,
    repository: join(root, 'repository'),
    pictures: join(root, 'copies'),
    kept,
    assertClosed: () => (isOpen ? Promise.reject(new Error('Foundry is running. Close it first.')) : Promise.resolve()),
    open: async (_folders, signIn) => {
      done.push('open');
      expect(existsSync(join(world, 'world.json'))).toBe(true);
      expect(existsSync(join(kept, 'sign-in.json'))).toBe(true);
      if (openFails) throw new Error('Foundry did not start');
      if (!signIn.ready) await signIn.finished();
      await meanwhile?.();
      return {
        scenes: () => Promise.resolve(scenes.map(({ _id, flags }) => ({ id: _id, flags: flags as object }))),
        addButton: () => {
          done.push('button');
          return buttonFails ? Promise.reject(new Error('no')) : Promise.resolve();
        },
        add: (from: MadeFrom, original: string | undefined) => {
          if (++made === fails) return Promise.reject(new Error('page.evaluate: Error: the scene is not valid\nmore'));
          if (made === stops) stop.abort();
          const data = sceneData(from, original);
          scenes.push({ ...asFoundry(data), _id: `scene${scenes.length}` });
          return Promise.resolve(true);
        },
        read: (id: string) => {
          const scene = scenes.find(({ _id }) => _id === id);
          return Promise.resolve(scene ? { scene, notes: journal } : null);
        },
        close: () => {
          done.push('close');
          return Promise.resolve();
        },
      };
    },
    signal: stop.signal,
    log: (line) => lines.push(line),
    fail: (line) => lines.push(line),
  };
  const code = await command(given);
  const said = lines.join('\n');
  expect(said).not.toMatch(/SECRET/);
  expect(said).not.toMatch(/[a-f0-9]{16}/);
  return { code, lines, said, done };
}
/** With the fields that Foundry adds. */
const asFoundry = (data: ReturnType<typeof sceneData>) => ({
  ...data, background: { ...data.background, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0 },
  environment: { darknessLevel: 0, globalLight: { enabled: true, darkness: { min: 0, max: 1 } } },
  walls: [], lights: [], drawings: [], tokens: [], sounds: [], notes: [], regions: [], ownership: { default: 0 }, _stats: { coreVersion: '13.351', createdTime: scenes.length },
});
const TALE = 'SECRET Tale';
const pathOf = (src: unknown) => join(root, 'UserData', 'Data', ...String(src).split('/'));

describe('npm run maps:prepare', () => {
  it('makes a scene for each map, with the copy for players and the original hidden over it', async () => {
    const crop: [number, number] = [40, 20];
    const bytes = testMap({ width: 2_000, height: 1_600, mark: 'A1' });
    const marked = await put('a.png', bytes, { ...MARKED, shown: { file: `${'c'.repeat(64)}.png`, columns: 20, rows: 16, feet: 5, use: 'play', crop } });
    const plain = await put('b.png', testPlan(1));
    const { code, lines, said, done } = await run(runPrepare, [TALE]);
    expect([code, done]).toEqual([0, ['open', 'button', 'close']]);
    expect(lines).toEqual(expect.arrayContaining([`Map ${marked}: made.`, `Map ${plain}: made, without an original: the adventure has no picture of this map with numbers on it. Take the numbers from the text of the book, or use words as labels.`]));
    expect(scenes).toHaveLength(2);
    const [scene] = scenes as [Scene];
    expect(scene).toMatchObject({ name: `Map ${marked}`, width: 2_000, height: 1_600, padding: 0, navigation: false, grid: { size: 100, distance: 5 } });
    const from = madeFrom(scene)!;
    expect(from).toMatchObject({ map: marked, hash: hashOf(bytes), also: [], file: `${'c'.repeat(64)}.png`, crop, gridSize: 100 });
    // Both under names that say nothing, in the folder of that world.
    expect(from.picture).toMatch(/^worlds\/maps-prepare\/maps\/[a-f0-9]{32}\.png$/);
    expect(readFileSync(pathOf(from.picture)).equals(bytes)).toBe(true);
    const [{ texture: { src } }] = scene.tiles as [{ texture: { src: string } }];
    expect(src).toMatch(/^worlds\/maps-prepare\/maps\/[a-f0-9]{32}\.webp$/);
    expect(await loadImage(readFileSync(pathOf(src)))).toMatchObject({ width: 1_960, height: 1_580 });
    // The password is not said, but where it is.
    const { you, service } = JSON.parse(readFileSync(join(kept, 'sign-in.json'), 'utf8')) as { you: { password: string }; service: { password: string } };
    expect(said).not.toContain(you.password);
    expect(said).not.toContain(service.password);
    expect(said).toMatch(/Mapmaker.*data\/prepared-maps\/sign-in\.json/);
    expect(said).toContain('  the book, no number needed: book.pdf');
  });

  it('leaves every scene that is there as it is, also under another name, and makes only those that are missing', async () => {
    const first = await put('a.png', testMap({ seed: 1 }));
    await run(runPrepare, [TALE]);
    Object.assign(scenes[0]!, { name: 'something else', walls: [{ c: [0, 0, 1, 1] }] });
    const before = JSON.stringify(scenes[0]);
    writeFileSync(join(world, 'work.db'), 'work');
    const second = await put('b.png', testMap({ seed: 2 }));
    const { code, lines } = await run(runPrepare, [TALE]);
    expect(code).toBe(0);
    expect(lines).toEqual(expect.arrayContaining([`Map ${first}: already there.`, expect.stringMatching(new RegExp(`^Map ${second}: made`))]));
    expect(JSON.stringify(scenes[0])).toBe(before);
    expect(scenes).toHaveLength(2);
    expect(readFileSync(join(world, 'work.db'), 'utf8')).toBe('work');
  });

  it('makes a scene that the user deleted only when its number is given', async () => {
    const [one, other] = [await put('a.png', testMap({ seed: 1 })), await put('b.png', testMap({ seed: 2 }))];
    await run(runPrepare, [TALE]);
    scenes = scenes.filter(({ name }) => name !== `Map ${one}`);
    const { code, lines } = await run(runPrepare, [TALE]);
    expect([code, scenes.length]).toEqual([0, 1]);
    expect(lines).toContain(`Map ${one}: you deleted its scene, so it was not made again. To have it back, add --maps=${one}.`);
    expect((await run(runPrepare, [TALE, `--maps=${one},${other}`])).lines).toEqual(expect.arrayContaining([expect.stringMatching(`^Map ${one}: made`), `Map ${other}: already there.`]));
  });

  it('makes one scene for versions that are surely the same, of the clearest, with the marks of the marked one', async () => {
    const small = await put('small.png', testPlan(1, { side: 1_600 }));
    const large = await put('large.png', testPlan(1, { side: 2_600 }));
    // Never shown, but it has the marks.
    await put('marked.png', testPlan(1, { side: 2_000, mark: 'A1' }), { ...MARKED, clean: false, shown: null });
    const floor = await put('floor.png', testPlan(2, { side: 2_000 }));
    const { lines } = await run(runPrepare, [TALE, `--maps=${small}`]);
    expect(lines).toEqual(expect.arrayContaining([`Map ${small}: map ${large} stands for it, as both are surely the same.`, `Map ${large}: made.`]));
    expect(scenes.map(({ name }) => name)).toEqual([`Map ${large}`]);
    expect(madeFrom(scenes[0])?.also).toEqual([hashOf(testPlan(1, { side: 1_600 }))]);
    // The scene that is there stands for all, whichever is asked for.
    expect((await run(runPrepare, [TALE, `--maps=${small},${floor}`])).lines).toEqual(expect.arrayContaining([
      `Map ${small}: already there as map ${large}, as both are surely the same.`, expect.stringMatching(`^Map ${floor}: made`),
      `Maps ${large} and ${floor} look alike, but may not be the same, so each counts as a map of its own. If one of them is enough, you need not prepare the others.`,
    ]));
  });

  it('lays the original of a map that only looks the same over one that has none, and says of which', async () => {
    const plain = await put('plain.png', testPlan(1));
    const near = await put('near.png', testPlan(2, { mark: 'A1' }), MARKED);
    const { lines } = await run(runPrepare, [TALE, `--maps=${plain}`]);
    expect(lines).toContain(`Map ${plain}: made, with the original of map ${near}, which looks like the same map: check that it lies right.`);
    expect(scenes[0]!.tiles).toHaveLength(1);
  });

  it('does not say that there is no original when it is only not in the folder', async () => {
    const number = await put('a.png', testMap(), MARKED);
    rmSync(join(folder, 'a.png'));
    expect((await run(runPrepare, [TALE])).lines).toContain(`Map ${number}: made, without its original: that is not in the folder of the adventure, or could not be read.`);
  });

  it('makes the scenes also when the button for the original could not be made, and says so', async () => {
    await put('a.png', testMap());
    const { code, lines } = await run(runPrepare, [TALE], { buttonFails: true });
    expect([code, scenes.length]).toEqual([1, 1]);
    expect(lines).toContain('The button that shows the originals could not be made: no. Run this command again.');
  });

  it('says by number why a map is not made', async () => {
    const look = await put('a.png', testMap({ seed: 1 }), { shown: { file: `${'a'.repeat(64)}.png`, columns: 9, rows: 9, feet: null, use: 'picture', crop: [0, 0] } });
    const held = await put('b.png', testMap({ seed: 2 }), { shown: null });
    const feet = await put('c.png', testMap({ seed: 3 }), { shown: { file: `${'d'.repeat(64)}.png`, columns: 9, rows: 9, feet: 3, use: 'play', crop: [0, 0] } });
    const { code, lines, done } = await run(runPrepare, [TALE, `--maps=${look},${held},${feet},999999`]);
    // Foundry is not started for nothing.
    expect([code, done]).toEqual([1, []]);
    expect(lines).toEqual([
      expect.stringMatching(`^Map ${look}: left out: .*only to look at`), expect.stringMatching(`^Map ${held}: left out: .*held back`), expect.stringMatching(`^Map ${feet}: left out: .*3 feet`),
      expect.stringMatching('^Map 999999: left out: there is no such number'), 'There is no map to prepare.',
    ]);
    expect(existsSync(world)).toBe(false);
  });

  it('keeps the world when it fails or is stopped, and goes on from there', async () => {
    const numbers = [await put('a.png', testMap({ seed: 1 })), await put('b.png', testMap({ seed: 2 })), await put('c.png', testMap({ seed: 3 }))];
    expect(await run(runPrepare, [TALE], { openFails: true })).toMatchObject({ code: 1, lines: expect.arrayContaining(['Foundry did not start']) as string[] });
    expect(existsSync(join(world, 'world.json'))).toBe(true);
    const failed = await run(runPrepare, [TALE], { fails: 2 });
    expect([failed.code, failed.done]).toEqual([1, ['open', 'button', 'close']]);
    expect(failed.said).toContain(`Map ${numbers[1]}: could not be made: page.evaluate: Error: the scene is not valid`);
    expect(scenes).toHaveLength(2);
    scenes = [];
    rmSync(join(kept, 'made.json'));
    const stopped = await run(runPrepare, [TALE], { stops: 1 });
    expect([stopped.code, stopped.done, scenes.length]).toEqual([1, ['open', 'button', 'close'], 1]);
    expect(stopped.lines.at(-1)).toMatch(/^Stopped\. What was done until then is kept/);
    expect((await run(runPrepare, [TALE])).code).toBe(0);
    expect(scenes).toHaveLength(3);
  });

  it('takes the folder that is given if none is found, and asks for it else', async () => {
    const number = await put('a.png', testMap(), MARKED);
    rmSync(join(folder, 'book.pdf'));
    const { code, said } = await run(runPrepare, [TALE]);
    expect([code, existsSync(world)]).toEqual([1, false]);
    expect(said).toMatch(/The folder of the adventure was not found.*Give it at the end/);
    expect((await run(runPrepare, [TALE, join('repository', 'reference', 'SECRET folder')])).lines).toContain(`Map ${number}: made.`);
  });

  it.each([
    ['Foundry is running', [TALE], { isOpen: true }, /Foundry is running/], ['there is no such adventure', ['Other'], {}, /No adventure/],
    ['it is not known where Foundry is', [TALE], { env: { FOUNDRY_APP_PATH: '' } }, /FOUNDRY_APP_PATH/], ['a word is not known', [TALE, '--remove'], {}, /How to use it/],
  ] as [string, string[], How, RegExp][])('does nothing when %s', async (_what, argv, how, said) => {
    await put('a.png', testMap());
    const made = await run(runPrepare, argv, how);
    expect([made.code, made.done, existsSync(world), existsSync(kept)]).toEqual([1, [], false, false]);
    expect(made.said).toMatch(said);
  });

  it('does nothing while another run is at it, or when a world of somebody else has that name', async () => {
    await put('a.png', testMap());
    const letGo = await holdAlone(loadTestDatabaseUrl(process.env), PREPARE_LOCK);
    expect((await run(runPrepare, [TALE])).said).toMatch(/Another npm run/);
    await letGo!();
    // Else what is read here could be of a picture that is painted anew meanwhile.
    const maps = await holdAlone(loadTestDatabaseUrl(process.env));
    for (const command of [runPrepare, runCollect]) expect((await run(command, [TALE])).said).toBe('npm run adventure:maps is running. Wait until it has ended.');
    await maps!();
    mkdirSync(world);
    writeFileSync(join(world, 'world.json'), '{"id":"maps-prepare","title":"My game"}');
    for (const command of [runPrepare, runCollect]) {
      const { code, done } = await run(command, [TALE]);
      expect([code, done]).toEqual([1, []]);
    }
    expect(readdirSync(world)).toEqual(['world.json']);
  });
});

const wall = (c: number[], more: object = {}) => ({ _id: 'w', c, light: 20, move: 20, sight: 20, sound: 20, dir: 0, door: 0, ds: 0, threshold: null, flags: {}, ...more });
const label = (text: string, x: number, y: number) => ({ text, x: x - 20, y: y - 20, shape: { width: 40, height: 40 } });
/** Two rooms with a wall between them, and in it a secret door that is locked. */
const ROOMS = {
  walls: [
    [200, 200, 1_000, 200], [200, 800, 1_000, 800], [200, 200, 200, 800], [1_000, 200, 1_000, 800], [600, 200, 600, 400], [600, 500, 600, 800],
  ].map((c) => wall(c)).concat(wall([600, 400, 600, 500], { door: 2, ds: 2 }), wall([1_000, 400, 1_000, 500], { door: 1 })),
  drawings: [label('1', 350, 350), label('2', 750, 350), label('start', 1_250, 450)],
};
const drawOn = (number: number, rest: string, more: object = ROOMS) => {
  const scene = scenes.find((each) => madeFrom(each)?.map === number)!;
  Object.assign(scene, more, { name: `Map ${number}${rest}` });
  return scene;
};
const preparedOf = async (bytes: Buffer) => (await store().prepared(await adventure())).get(hashOf(bytes));

describe('npm run maps:collect', () => {
  const MAP = testMap({ width: 2_000, height: 1_600, seed: 1 });
  const OTHER = testMap({ width: 2_000, height: 1_600, seed: 2 });
  let number: number;
  let other: number;
  beforeEach(async () => {
    [number, other] = [await put('a.png', MAP), await put('b.png', OTHER)];
    await run(runPrepare, [TALE]);
  });

  it('takes a finished map, with its rooms, what is secret and where the book tells of it, and changes nothing', async () => {
    drawOn(number, ' p3-5');
    const before = JSON.stringify(scenes);
    const { code, lines, done } = await run(runCollect, [TALE]);
    expect([code, done]).toEqual([0, ['open', 'close']]);
    expect(lines).toContain(`Map ${number}: taken, with 2 rooms.`);
    expect(lines.at(-1)).toBe('1 map taken, 0 not taken, 1 not finished.');
    expect(JSON.stringify(scenes)).toBe(before);
    const prepared = (await preparedOf(MAP))!;
    expect(prepared).toMatchObject({
      file: `${hashOf(MAP)}.png`, also: [], scene: { width: 2_000, height: 1_600, gridSize: 100, feet: 5, lit: true, lights: [] },
      known: { secretDoors: [{ door: [600, 400, 600, 500], locked: true }], map: { columns: 20, rows: 16, start: { col: 12, row: 4 } }, book: { file: hashOf(BOOK), from: 3, to: 5 } },
    });
    expect(prepared.known.map.rooms.map(({ label: name }) => name)).toEqual(['1', '2']);
    expect(prepared.known.map.ways.map(({ by }) => by).sort()).toEqual(['door', 'secret']);
    // What players are sent has the wall where the door is, and no word.
    expect(prepared.scene.walls).toContainEqual({ c: [600, 200, 600, 800], move: 20, sight: 20, light: 20, sound: 20 });
    expect(JSON.stringify(prepared.scene)).not.toMatch(/secret|label|start|book/i);
    expect(existsSync(join(kept, `map-${number}.json`))).toBe(true);
    expect(existsSync(join(kept, `map-${other}.json`))).toBe(false);
  });

  const region = (name: string, x: number, y: number, width: number, height: number) => ({ _id: name, name, shapes: [{ type: 'rectangle', hole: false, x, y, width, height, rotation: 0 }] });

  it('takes the places that are marked with regions and notes, for the DM alone, and begins at one of them', async () => {
    journal = { n1: { name: 'SECRET journal', text: '<p>SECRET words</p>' } };
    drawOn(number, ' ready', {
      ...ROOMS, drawings: ROOMS.drawings.slice(0, 2), notes: [{ _id: 'n1', x: 250, y: 250, text: null }],
      regions: [region('1 Tables', 300, 300, 200, 100), region('Hatch to 7 and 8', 300, 300, 100, 100), region('Main entrance', 1_000, 400, 100, 100), region('Region', 0, 0, 100, 100), { _id: 'odd', name: 'odd', shapes: 7 }],
    });
    const before = JSON.stringify(scenes);
    const { code, lines } = await run(runCollect, [TALE]);
    expect(code).toBe(0);
    expect(lines).toEqual(expect.arrayContaining([`Map ${number}: the party arrives behind the door beside the region "Main entrance", as that lies outside of the rooms. If that is wrong, write the label start where it arrives.`, `Map ${number}: "Hatch to 7 and 8" names more than one room to which it leads, and only one is understood. Draw a region for each.`, `Map ${number}: these are not taken: 1 region without a name, 1 region that is not known here.`]));
    expect(JSON.stringify(scenes)).toBe(before);
    const { scene, known } = (await preparedOf(MAP))!;
    expect(known.places).toEqual([{ name: '1 Tables', squares: [63, 2] }, { name: 'Hatch to 7 and 8', squares: [63, 1] }, { name: 'Main entrance', squares: [90, 1] }, { name: 'SECRET journal', text: 'SECRET words', squares: [42, 1] }]);
    // The region lies outside of the door, and the room begins behind it.
    expect(known.map.start).toEqual({ col: 9, row: 4 });
    expect(JSON.stringify(scene)).not.toMatch(/Tables|entrance|SECRET/i);
    // The backup is the scene alone, as Foundry imports it.
    const backup = readFileSync(join(kept, `map-${number}.json`), 'utf8');
    expect(JSON.parse(backup)).toMatchObject({ name: `Map ${number} ready`, notes: [{ _id: 'n1' }] });
    expect(backup).not.toMatch(/SECRET (journal|words)/);
  });

  describe('with tiles and sounds', () => {
    const tile = (src: string, more: object = {}) => ({ _id: 't', x: 300, y: 300, width: 100, height: 100, hidden: false, flags: {}, texture: { src }, ...more });
    const sound = (path: string, more: object = {}) => ({ _id: 's', x: 300, y: 300, radius: 20, volume: 0.5, hidden: false, path, flags: {}, ...more });
    const [ROOF, BROOK, OLD] = [`${hashOf(Buffer.from(SVG))}.svg`, `${hashOf(Buffer.from('OggS brook'))}.ogg`, `${'9'.repeat(64)}.webp`];
    const filesOf = () => readdirSync(join(kept, 'files')).sort();
    beforeEach(() => {
      mkdirSync(join(root, 'UserData', 'Data', 'SECRET'));
      mkdirSync(join(root, 'app', 'resources', 'app', 'public', 'icons'), { recursive: true });
      writeFileSync(join(root, 'UserData', 'Data', 'SECRET', 'brook.ogg'), 'OggS brook');
      writeFileSync(join(root, 'app', 'resources', 'app', 'public', 'icons', 'SECRET.svg'), SVG);
    });
    const draws = (more: object = {}) => drawOn(number, ' ready', { ...ROOMS, tiles: [tile('icons/SECRET.svg'), tile('SECRET/gone.png'), tile('icons/SECRET.svg', { hidden: true })], sounds: [sound('SECRET/brook.ogg'), sound('SECRET/gone.ogg'), sound('SECRET/lost.ogg')], ...more });

    it('takes those that players may see and hear, keeps their files, and says what it left out', async () => {
      draws();
      const before = JSON.stringify(scenes);
      const { code, lines } = await run(runCollect, [TALE]);
      expect(code).toBe(0);
      expect(lines.filter((line) => /tile|sound/.test(line))).toEqual([
        `Map ${number}: 1 tile is not taken, as it is hidden.`, `Map ${number}: 1 tile is not taken, as its file is gone.`, `Map ${number}: 2 sounds are not taken, as their files are gone.`,
      ]);
      const { scene } = (await preparedOf(MAP))!;
      expect(scene).toMatchObject({ tiles: [{ file: ROOF, x: 300, y: 300 }], sounds: [{ file: BROOK, radius: 20 }] });
      expect(JSON.stringify(scene)).not.toMatch(/SECRET/);
      expect(filesOf()).toEqual([ROOF, BROOK].sort());
      expect(JSON.stringify(scenes)).toBe(before);
    });

    it('refuses only the map whose files cannot be copied, and keeps what was taken of it before', async () => {
      draws({ tiles: [], sounds: [] });
      await run(runCollect, [TALE]);
      const before = await preparedOf(MAP);
      draws();
      drawOn(other, ' ready');
      // No folder can be made where there is a file.
      writeFileSync(join(kept, 'files'), 'x');
      const { code, lines } = await run(runCollect, [TALE]);
      expect(code).toBe(1);
      expect(lines).toEqual(expect.arrayContaining([
        `Map ${number}: the files of its tiles and sounds could not be copied to data/prepared-maps/files. Is the disk full?`, `Map ${number}: not taken until this is put right. What was taken of it before stays.`,
        `Map ${other}: taken, with 2 rooms.`, '1 map taken, 1 not taken, 0 not finished.',
      ]));
      expect(await preparedOf(MAP)).toEqual(before);
    });

    it('removes old files that no map of any adventure uses, once all went well', async () => {
      draws();
      await run(runCollect, [TALE]);
      const isOld = () => {
        writeFileSync(join(kept, 'files', OLD), 'x');
        for (const file of filesOf()) utimesSync(join(kept, 'files', file), new Date(0), new Date(0));
      };
      isOld();
      // The roof is used only by a map of another adventure now.
      await store().replace('Another Tale', [{ path: 'b.pdf', hash: 'h', pages: 1, role: 'book', sections: [] }]);
      const another = (await store().find('Another Tale'))!;
      const before = (await preparedOf(MAP))!;
      await store().saveMap(another, { ...(await store().maps(await adventure())).find(({ hash }) => hash === hashOf(MAP))! });
      await store().savePrepared(another, hashOf(MAP), { ...before, scene: { ...before.scene, sounds: [] } });
      draws({ tiles: [] });
      drawOn(other, ' p3-50');
      expect((await run(runCollect, [TALE])).code).toBe(1);
      expect(filesOf()).toEqual([ROOF, BROOK, OLD].sort());
      drawOn(other, '');
      expect((await run(runCollect, [TALE])).code).toBe(0);
      expect(filesOf()).toEqual([ROOF, BROOK].sort());
      draws({ tiles: [], sounds: [] });
      await run(runCollect, [TALE]);
      expect(filesOf()).toEqual([ROOF]);
    });
  });

  it('says of the numbers in the pages only those that are of no other map', async () => {
    const text = ['2A. The Hall', '2B. The Shrine', '2C. The Loft', '2D. The Attic', '2E. The Roof', '3A. The Well'].map((heading) => `${heading}\nIt is cold and dark in here, and nobody has swept the floor since the thaw, as the dust on the sill tells.`).join('\n');
    await store().replace(TALE, [{ path: 'book.pdf', hash: hashOf(BOOK), pages: 9, role: 'book', sections: [{ title: 'Cellar', above: [], also: [], page: 3, lastPage: 5, text }] }]);
    const rooms = (one: string, two: string) => ({ ...ROOMS, drawings: [label(one, 350, 350), label(two, 750, 350)] });
    const said = (lines: string[], map: number) => lines.filter((line) => line.startsWith(`Map ${map}: the pages have`));
    drawOn(number, ' p3-5', { ...rooms('2A', '2B'), regions: [region('2A stairs to 2D', 300, 300, 100, 100)] });
    const alone = `Map ${number}: the pages have the numbers 2C and 2E, and no room here has them as its label. That is right if they are on another map.`;
    expect(said((await run(runCollect, [TALE])).lines, number)).toEqual([alone]);
    // One that is taken after it in the same run.
    drawOn(other, ' p3-5', rooms('2C', 'loft'));
    const both = (await run(runCollect, [TALE])).lines;
    expect(said(both, number)).toEqual([`Map ${number}: the pages have the number 2E, and no room here has it as its label. That is right if it is on another map.`]);
    expect(said(both, other)).toEqual([expect.stringContaining('the numbers 2D and 2E')]);
    // One that was taken before.
    expect(said((await run(runCollect, [TALE, `--maps=${number}`])).lines, number)).toEqual([expect.stringContaining('the number 2E,')]);
    // One of other pages has rooms of its own by these numbers.
    drawOn(other, ' p8-9', rooms('2C', 'loft'));
    expect(said((await run(runCollect, [TALE])).lines, number)).toEqual([alone]);
  });

  it('says what is wrong, takes the others, and keeps what was taken before', async () => {
    drawOn(number, ' p3-5');
    drawOn(other, ' ready');
    await run(runCollect, [TALE]);
    const before = await preparedOf(MAP);
    drawOn(number, ' p3-50', { walls: [], drawings: [...ROOMS.drawings, label('start', 750, 650)] });
    const { code, lines } = await run(runCollect, [TALE]);
    expect(code).toBe(1);
    expect(lines).toEqual(expect.arrayContaining([
      `Map ${number}: the label start is used twice.`, `Map ${number}: there is no page 50 in that file.`, `Map ${number}: not taken until this is put right. What was taken of it before stays.`, `Map ${other}: taken, with 2 rooms.`,
      '1 map taken, 1 not taken, 0 not finished.',
    ]));
    expect(await preparedOf(MAP)).toEqual(before);
    // Without its walls something may have gone wrong.
    expect(readdirSync(kept).filter((name) => name.startsWith(`map-${number}-20`))).toHaveLength(1);
    expect(lines.join('\n')).toMatch(new RegExp(`Map ${number}: much less is drawn on it than at the last run`));
  });

  it('takes only those that are asked for, and keeps a map that is no longer marked as finished', async () => {
    drawOn(number, ' ready');
    drawOn(other, ' ready');
    expect((await run(runCollect, [TALE, `--maps=${number}`])).lines).toContain('1 map taken, 0 not taken, 0 not finished.');
    expect(await preparedOf(OTHER)).toBeUndefined();
    drawOn(number, '');
    const { code, lines } = await run(runCollect, [TALE]);
    expect(code).toBe(0);
    expect(lines).toContain(`Map ${number}: its scene is not marked as finished any more. What was taken of it before stays.`);
    expect(await preparedOf(MAP)).toBeDefined();
    expect((await run(runCollect, [TALE, '--maps=999999'])).lines).toContain('Map 999999: it has no scene. npm run maps:prepare makes one.');
  });

  it('refuses a scene that has the number of another map, that nobody made for a map, or that is there twice', async () => {
    drawOn(number, '').name = `Map ${other} ready`;
    scenes.push({ ...scenes[0]!, _id: 'own', name: 'Map 77 ready', flags: {} });
    const { code, lines } = await run(runCollect, [TALE]);
    expect(code).toBe(1);
    expect(lines).toEqual(expect.arrayContaining([`Map ${other}: this scene was made for map ${number}. Put that number into its name.`, expect.stringMatching('^Map 77: this scene was not made by npm run maps:prepare')]));
    drawOn(number, ' ready');
    scenes.push({ ...scenes[0]!, _id: 'twin' });
    expect((await run(runCollect, [TALE])).lines).toEqual(expect.arrayContaining([expect.stringMatching(`^Map ${number}: two scenes with this number are finished`)]));
    // Of both there is a backup.
    expect(readdirSync(kept)).toEqual(expect.arrayContaining([`map-${number}-twin.json`, `map-${number}.json`]));
  });

  it('goes by the copy as it is now if that has the same size, and refuses a map that has none any more', async () => {
    drawOn(number, ' ready');
    const row = (await store().maps(await adventure())).find(({ hash }) => hash === hashOf(MAP))!;
    const again = `${'e'.repeat(64)}.png`;
    writeFileSync(join(root, 'copies', again), MAP);
    // The one that was drawn on is still there, and may have a mark on it that was found later.
    await store().saveMap(await adventure(), { ...row, shown: { ...row.shown!, file: again } });
    expect((await run(runCollect, [TALE])).code).toBe(0);
    expect((await preparedOf(MAP))?.file).toBe(again);
    await store().saveMap(await adventure(), { ...row, shown: { ...row.shown!, file: again, crop: [50, 0] } });
    expect((await run(runCollect, [TALE])).said).toMatch(`Map ${number}: its picture for players is gone, or was made anew`);
    // What was taken with the one before stays, and it is never the one that was drawn on.
    expect((await preparedOf(MAP))?.file).toBe(again);
    await store().saveMap(await adventure(), { ...row, clean: false, shown: null });
    expect((await run(runCollect, [TALE])).said).toMatch(`Map ${number}: its picture for players is gone`);
  });

  it('does not take a map whose picture was changed while it was read', async () => {
    drawOn(number, ' ready');
    const row = (await store().maps(await adventure())).find(({ hash }) => hash === hashOf(MAP))!;
    const meanwhile = async () => store().saveMap(await adventure(), { ...row, ...MARKED, shown: { ...row.shown!, file: `${'e'.repeat(64)}.png` } });
    const { code, lines } = await run(runCollect, [TALE], { meanwhile });
    expect(code).toBe(1);
    expect(lines).toEqual(expect.arrayContaining([`Map ${number}: npm run adventure:maps changed its picture meanwhile. Run npm run maps:collect again.`, '0 maps taken, 1 not taken, 1 not finished.']));
    expect(await preparedOf(MAP)).toBeUndefined();
  });

  it('lists the files when the name of a scene has the wrong one', async () => {
    drawOn(number, ' p3 f6');
    const { lines } = await run(runCollect, [TALE]);
    expect(lines).toEqual(expect.arrayContaining([`Map ${number}: there is no file 6.`, '  the book, no number needed: book.pdf']));
  });

  it('says it if there is nothing of this service to read', async () => {
    rmSync(world, { recursive: true });
    const { code, said, done } = await run(runCollect, [TALE]);
    expect([code, done]).toEqual([1, []]);
    expect(said).toMatch(/maps:prepare/);
    expect(existsSync(world)).toBe(false);
  });

  it('leaves out what it does not know, and scenes of other adventures', async () => {
    drawOn(number, ' ready', { ...ROOMS, walls: [wall([0, 0, 9, 9], { move: 7 })] });
    const theirs = structuredClone(scenes[0]!);
    (theirs.flags as Record<string, { prepare: MadeFrom }>)[MODULE_ID]!.prepare = { ...madeFrom(theirs)!, map: 5_000, hash: 'f'.repeat(64) };
    scenes.push({ ...theirs, _id: 'theirs', name: 'Map 5000 ready' });
    const { code, lines } = await run(runCollect, [TALE]);
    expect(code).toBe(1);
    expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(`^Map ${number}: something in this scene is not known here`)]));
    expect(lines.join('\n')).not.toMatch(/Map 5000/);
  });
});
