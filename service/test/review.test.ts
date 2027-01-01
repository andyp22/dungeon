import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAPS_FOLDER } from '@dungeon/shared';
import { createCanvas } from '@napi-rs/canvas';
import { eq, sql } from 'drizzle-orm';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { loadTestDatabaseUrl } from '../src/config';
import { adventureStore } from '../src/db/adventures';
import { migrateDatabase } from '../src/db/migrate';
import { holdAlone } from '../src/db/lock';
import { adventureMaps, campaigns, mapFiles } from '../src/db/schema';
import { gameStore } from '../src/db/store';
import { REVIEW_GAME, REVIEW_LOCK, REVIEW_WORLD, type ReviewWorld, runReview } from '../src/review/run';
import { openEmptyTestDatabase } from './database';

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let root: string;
let copies: string;
let world: string;
beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());

const HASH = 'ab'.repeat(32);
const HIDDEN: [number, number, number, number] = [50, 250, 100, 250];
let number: number;
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'review-'));
  copies = join(root, 'UserData', 'Data', ...MAPS_FOLDER.split('/'));
  world = join(root, 'UserData', 'Data', 'worlds', REVIEW_WORLD.id);
  for (const folder of [join(root, 'app'), join(root, 'book'), copies, join(root, 'UserData', 'Data', 'worlds', 'mine')]) mkdirSync(folder, { recursive: true });
  const { db } = connection;
  await db.execute(sql`truncate adventures, map_files, campaigns cascade`);
  const store = adventureStore(db);
  await store.replace('SECRET Tale', [{ path: 'book.pdf', hash: 'h1', pages: 1, role: 'book', sections: [] }]);
  const adventure = (await store.find('SECRET Tale'))!;
  const shown = { file: `${HASH}.png`, columns: 10, rows: 10, feet: 5, use: 'play', crop: [0, 0] };
  await db.insert(adventureMaps).values({
    adventure, hash: HASH, width: 500, height: 500, print: '', inPdf: false, used: true, isMap: true, forPlayers: true, gridDrawn: false, place: 'SECRET place', description: 'SECRET', marks: [], clean: true, shown: shown as unknown as typeof adventureMaps.$inferInsert['shown'],
  });
  await store.savePrepared(adventure, HASH, {
    file: `${HASH}.png`, also: [], scene: { width: 500, height: 500, gridSize: 50, feet: 5, walls: [{ c: [0, 250, 500, 250], move: 20, sight: 20, light: 20, sound: 20 }], lights: [], lit: true },
    known: { secretDoors: [{ open: [HIDDEN], add: [], door: HIDDEN, at: { col: 1, row: 5 } }], map: { columns: 10, rows: 10, rooms: [], ways: [] } },
  });
  [[, number]] = [...(await store.numbers(adventure))] as [[string, number]];
  writeFileSync(join(root, 'book', `${HASH}.png`), createCanvas(500, 500).toBuffer('image/png'));
});
afterEach(() => rmSync(root, { recursive: true }));

/** A Foundry that makes every scene, with the world as a folder. */
async function run(argv: string[], { fails, lookFails, isOpen, opensWhileBuilt, stopsWhileBuilt }: { fails?: Error; lookFails?: Error; isOpen?: boolean; opensWhileBuilt?: boolean; stopsWhileBuilt?: boolean } = {}) {
  const stop = new AbortController();
  const lines: string[] = [];
  const done: string[] = [];
  let isNowOpen = isOpen;
  let password = '';
  const open = (): Promise<ReviewWorld> => {
    mkdirSync(world);
    writeFileSync(join(world, 'world.json'), JSON.stringify(REVIEW_WORLD));
    return Promise.resolve({
      tester: 'testertestertest',
      execute: ({ name }) => (fails
        ? Promise.reject(fails)
        : Promise.resolve({ type: 'command-result', id: 'x', ok: true, data: name === 'spawn' ? { creatures: [{ id: 't', name: 'Tester', at: { col: 1, row: 1 } }] } : { id: 'scene', name: 'Map' } })),
      finish: (made, given) => {
        password = given;
        done.push(`finish ${made.map((each) => each.number).join()}`);
        return Promise.resolve();
      },
      look: async (_made, save) => {
        await save(`${number}-player.png`, Buffer.from('x'));
        if (lookFails) throw lookFails;
        return [{ number, walls: 1 }];
      },
      close: () => {
        done.push('close');
        return Promise.resolve();
      },
    });
  };
  const code = await runReview({
    argv,
    env: { DATABASE_URL: loadTestDatabaseUrl(process.env), FOUNDRY_APP_PATH: join(root, 'app'), FOUNDRY_DATA_PATH: join(root, 'UserData') },
    repository: join(root, 'repository'),
    pictures: join(root, 'book'),
    kept: join(root, 'kept'),
    open,
    build: () => {
      if (opensWhileBuilt) isNowOpen = true;
      // As a signal that came while the build kept everything waiting.
      if (stopsWhileBuilt) setImmediate(() => stop.abort());
    },
    install: () => void done.push('install'),
    assertClosed: () => (isNowOpen ? Promise.reject(new Error('Foundry is running. Close it first.')) : Promise.resolve()),
    signal: stop.signal,
    log: (line) => lines.push(line),
    fail: (line) => lines.push(line),
  });
  expect(lines.join('\n')).not.toMatch(/SECRET|hidden|secret/i);
  expect(lines.join('\n')).not.toContain(HASH.slice(0, 16));
  return { code, lines, done, password };
}
const files = () => connection.db.select().from(mapFiles);

describe('the world in which maps are checked', () => {
  it('has the maps of the adventure, and only copies that are kept as its own', async () => {
    const { code, lines, done, password } = await run(['secret tale', `--maps=${number},999999`]);
    expect(code).toBe(0);
    expect(lines).toContain(`Map ${number}: made`);
    expect(done).toEqual(['install', `finish ${number}`, 'close']);
    // Said once, and kept nowhere.
    expect(password.length).toBeGreaterThanOrEqual(10);
    expect(lines.join('\n').split(password)).toHaveLength(2);
    expect(JSON.stringify([await files(), await connection.db.select().from(campaigns)])).not.toContain(password);
    const [kept, ...more] = await files();
    expect(more).toEqual([]);
    // What only the DM may know stays in the database.
    expect(kept).toMatchObject({ ...REVIEW_GAME, bookMap: HASH, known: { secretDoors: [{ door: HIDDEN }] } });
    expect(readdirSync(copies)).toEqual([kept!.file]);
  });

  it('has copies of the files of tiles and sounds, which go with it', async () => {
    const store = adventureStore(connection.db);
    const adventure = (await store.find('SECRET Tale'))!;
    const [roof, brook] = [`${'1'.repeat(64)}.svg`, `${'2'.repeat(64)}.ogg`];
    mkdirSync(join(root, 'kept'));
    for (const file of [roof, brook]) writeFileSync(join(root, 'kept', file), file);
    const prepared = (await store.prepared(adventure)).get(HASH)!;
    await store.savePrepared(adventure, HASH, { ...prepared, scene: { ...prepared.scene, tiles: [{ file: roof, x: 0, y: 0, width: 100, height: 100 }], sounds: [{ file: brook, x: 0, y: 0, radius: 20, volume: 0.5 }] } });
    expect((await run(['SECRET Tale', `--maps=${number}`])).code).toBe(0);
    expect(readdirSync(copies).map((file) => file.split('.')[1]).sort()).toEqual(['ogg', 'png', 'svg']);
    expect(readdirSync(copies).sort()).toEqual((await files()).map(({ file }) => file).sort());
    await run(['--remove']);
    expect(readdirSync(copies)).toEqual([]);
    expect(readdirSync(join(root, 'kept')).sort()).toEqual([roof, brook].sort());
  });

  it('leaves out what a prepared map stands for, and says so', async () => {
    const { db } = connection;
    const store = adventureStore(db);
    const adventure = (await store.find('SECRET Tale'))!;
    const twin = 'e'.repeat(64);
    const row = (await store.maps(adventure))[0]!;
    await store.saveMap(adventure, { ...row, hash: twin });
    await store.savePrepared(adventure, HASH, { ...(await store.prepared(adventure)).get(HASH)!, also: [twin] });
    const other = (await store.numbers(adventure)).get(twin)!;
    expect((await run(['SECRET Tale', `--maps=${number},${other}`])).lines).toContain(`Map ${other}: left out: it is the same as map ${number}, which is prepared`);
  });

  it('is removed with its rows and its own copies, and nothing of a game', async () => {
    await run(['SECRET Tale', `--maps=${number}`]);
    const game = { worldId: 'mine', userId: 'someone' };
    const theirs = await gameStore(connection.db, game).mapFile('h', 'png');
    writeFileSync(join(copies, theirs), 'theirs');
    const { code } = await run(['--remove']);
    expect(code).toBe(0);
    expect(readdirSync(copies)).toEqual([theirs]);
    expect(await files()).toMatchObject([game]);
    expect(await connection.db.select().from(campaigns).where(eq(campaigns.worldId, REVIEW_WORLD.id))).toEqual([]);
    expect(readdirSync(join(root, 'UserData', 'Data', 'worlds'))).toEqual(['mine']);
    expect((await run(['--remove'])).code).toBe(0);
  });

  it('is made anew by the next run, and nothing of a run that failed stays', async () => {
    await run(['SECRET Tale', `--maps=${number}`]);
    const [first] = readdirSync(copies);
    await run(['SECRET Tale', `--maps=${number}`]);
    expect(readdirSync(copies)).toHaveLength(1);
    expect(readdirSync(copies)).not.toEqual([first]);
    const { code, done } = await run(['SECRET Tale', `--maps=${number}`], { fails: new Error('the bridge closed') });
    expect([code, done]).toEqual([1, ['install', 'close']]);
    expect(readdirSync(copies)).toEqual([]);
    expect(existsSync(world)).toBe(false);
    expect(await files()).toEqual([]);
  });

  it('does not print the values of a query that failed', async () => {
    const { code, lines } = await run(['SECRET Tale', `--maps=${number}`], { fails: new DrizzleQueryError('insert', ['SECRET Tale'], new Error('the disk is full')) });
    expect([code, lines.at(-1)]).toEqual([1, 'the disk is full']);
  });

  it('is not kept without a single map', async () => {
    const { code } = await run(['SECRET Tale', '--maps=999999']);
    expect(code).toBe(1);
    expect(existsSync(world)).toBe(false);
  });

  it('writes what was seen beside the pictures', async () => {
    const shots = join(root, 'shots');
    await run(['SECRET Tale', `--maps=${number},999999`, `--shots=${shots}`]);
    expect(JSON.parse(readFileSync(join(shots, 'results.json'), 'utf8'))).toEqual([{ number, walls: 1 }, { number: 999999, reason: expect.stringMatching(/no such number/) }]);
  });

  it('takes back the pictures it made if it fails, and no others', async () => {
    const shots = join(root, 'shots');
    const failing = { lookFails: new Error('the browser closed') };
    expect((await run(['SECRET Tale', `--maps=${number}`, `--shots=${shots}`], failing)).code).toBe(1);
    expect(existsSync(shots)).toBe(false);
    mkdirSync(shots);
    writeFileSync(join(shots, 'mine.png'), 'mine');
    await run(['SECRET Tale', `--maps=${number}`, `--shots=${shots}`], failing);
    expect(readdirSync(shots)).toEqual(['mine.png']);
  });

  it('is neither made nor removed while another run is at it', async () => {
    await run(['SECRET Tale', `--maps=${number}`]);
    const before = readdirSync(copies);
    const letGo = await holdAlone(loadTestDatabaseUrl(process.env), REVIEW_LOCK);
    try {
      // The other command does not stand in the way.
      await (await holdAlone(loadTestDatabaseUrl(process.env)))!();
      for (const argv of [['SECRET Tale', `--maps=${number}`], ['--remove']]) {
        const { code, lines, done } = await run(argv);
        expect([code, done]).toEqual([1, []]);
        expect(lines.join()).toMatch(/Another npm run maps:review is running/);
      }
      expect(readdirSync(copies)).toEqual(before);
      expect(existsSync(world)).toBe(true);
    } finally {
      await letGo!();
    }
  });

  it.each([['Foundry was opened', { opensWhileBuilt: true }], ['the run was stopped', { stopsWhileBuilt: true }]])('is left as it is, and nothing is installed, if %s while the module was built', async (_what, how) => {
    await run(['SECRET Tale', `--maps=${number}`]);
    const before = readdirSync(copies);
    const { code, done } = await run(['SECRET Tale', `--maps=${number}`], how);
    expect([code, done]).toEqual([1, []]);
    expect(readdirSync(copies)).toEqual(before);
    expect(existsSync(world)).toBe(true);
  });

  it.each([
    ['a world of somebody else', ['SECRET Tale', '--maps=1'], {}, true],
    ['a world of somebody else, to be removed', ['--remove'], {}, true],
    ['a Foundry that is running', ['SECRET Tale', '--maps=1'], { isOpen: true }, false],
    ['a Foundry that is running, to be removed', ['--remove'], { isOpen: true }, false],
    ['no such adventure', ['Other', '--maps=1'], {}, false],
  ])('leaves all as it is with %s', async (_what, argv, how, isTheirs) => {
    if (isTheirs) {
      mkdirSync(world);
      writeFileSync(join(world, 'world.json'), JSON.stringify({ ...REVIEW_WORLD, title: 'My game' }));
    }
    const { code, done } = await run(argv, how);
    expect([code, done]).toEqual([1, []]);
    expect(existsSync(world)).toBe(isTheirs);
    expect(await files()).toEqual([]);
  });
});
