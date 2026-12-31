import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Canvas } from '@napi-rs/canvas';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FloorPlan } from '../src/adventure/floor-plan';
import { type MapsRun, runMaps } from '../src/adventure/maps';
import { NO_MARKS, testFloorPlan, testPlan, testRooms } from '../src/adventure/test-map';
import { testImage, testPdf } from '../src/adventure/test-pdf';
import type { MapRow } from '../src/adventure/versions';
import { loadTestDatabaseUrl } from '../src/config';
import { adventureStore } from '../src/db/adventures';
import { migrateDatabase } from '../src/db/migrate';
import { holdAlone } from '../src/db/lock';
import { type FakeStep, createFakeProvider } from '../src/dm/providers/fake';
import type { DmProvider } from '../src/dm/providers/types';
import { openEmptyTestDatabase } from './database';

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let root: string;
let folder: string;
beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());
beforeEach(async () => {
  await connection.db.execute(sql`truncate adventures cascade`);
  root = mkdtempSync(join(tmpdir(), 'dungeon-walls-'));
  folder = join(root, 'SECRET-Tale');
  mkdirSync(folder);
  await store().replace('SECRET-Tale', [{ path: 'book.pdf', hash: 'h1', pages: 1, role: 'book', sections: [] }]);
});
afterEach(() => rmSync(root, { recursive: true }));

const store = () => adventureStore(connection.db);
const adventure = async () => (await store().find('SECRET-Tale'))!;
const stored = async () => store().maps(await adventure());

type Box = [number, number, number, number];
const [A, B]: [Box, Box] = [[2, 2, 8, 8], [9, 2, 15, 8]];
const GAP: Box = [7.9, 4.5, 9.1, 5.5];
const DOOR: Box = [8.5, 4.5, 8.5, 5.5];
/** Squares of 72 pixels, which are drawn. */
const SCALE = 1.8;
const S: [string, number, number] = ['S', 8.35, 4.2];
const hall = (more: Parameters<typeof testRooms>[0] = {}) => testRooms({ rooms: [A, B], scale: SCALE, lines: true, ...more });
const put = (name: string, canvas: Canvas) => writeFileSync(join(folder, name), canvas.toBuffer('image/png'));

const SAID = { isMap: true, area: null, playersMaySee: true, gridDrawn: true, feetPerSquare: 5, place: 'SECRET place', description: 'Two halls', marks: NO_MARKS };
const says = (more: object = {}): FakeStep[] => [{ tool: 'record_picture', input: { ...SAID, ...more } }];
const clean: FakeStep[] = [{ tool: 'record_check', input: { playersMaySee: true, marks: [] } }];
const marked = { playersMaySee: false, marks: { ...NO_MARKS, circles: [{ x: 355, y: 270, radius: 15 }] } };

const PLAN = testFloorPlan([{ box: A, label: '1' }, { box: B, label: '2' }], [{ c: DOOR, kind: 'secret' }]);
/** The answer that gives such a plan: its doors are in the left upper quarter. */
const plans = ({ inside, rooms, doors }: FloorPlan = PLAN): FakeStep[] => {
  const place = ({ x, y }: { x: number; y: number }) => ({ x: x / 0.55, y: y / 0.55 });
  return [{ tool: 'record_plan', input: { inside, rooms, doors: doors.map(({ from, to, kind }) => ({ picture: 'left upper', from: place(from), to: place(to), kind })) } }];
};
const NO_PLAN: FloorPlan = { inside: false, rooms: [], doors: [] };

async function run(script: FakeStep[][], { flags = [], provider, signal, open }: { flags?: string[]; provider?: DmProvider; signal?: AbortSignal; open?: MapsRun['open'] } = {}) {
  const fake = createFakeProvider(script);
  const printed: string[] = [];
  const code = await runMaps({
    argv: [folder, ...flags],
    cwd: root,
    env: { DATABASE_URL: loadTestDatabaseUrl(process.env), GM_MODEL: 'some-model' },
    pictures: join(root, 'kept'),
    corrections: join(root, 'corrections.json'),
    provider: provider ?? fake,
    signal,
    saveWaitMs: 1,
    ...(open && { open }),
    log: (line) => printed.push(line),
    fail: (line) => printed.push(line),
  });
  expect(printed.join('\n')).not.toMatch(/SECRET/);
  return { code, printed, requests: fake.requests };
}
const walls = (...script: FakeStep[][]) => run(script, { flags: ['--walls'] });
const wallsOf = (row?: MapRow) => {
  const made = row?.shown?.walls;
  return made && 'lines' in made ? made : undefined;
};
const problemOf = (row?: MapRow) => {
  const made = row?.shown?.walls;
  return made && 'problem' in made ? made.problem : undefined;
};
/** Changes what is stored of the walls of a map, to see whether they are made again. */
async function change(row: MapRow, more: object) {
  await store().saveWalls(await adventure(), row.hash, { ...row.shown!.walls!, ...more }, row.shown!);
}

/** A database that does something when a row is saved, the `at`th time, or from then on. */
function whenSaving(act: () => void, at = 1, isLasting = false) {
  let saved = 0;
  const db = new Proxy(connection.db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if ((key === 'insert' || key === 'update') && ++saved >= at && (saved === at || isLasting)) act();
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
  return { db, done: () => saved >= at };
}

describe('asking where the walls of the maps are', () => {
  it('asks once about the version with its marks, as printed, and gives all versions walls', async () => {
    put('a.png', hall());
    put('b.png', hall({ letter: S }));
    expect(await run([says(), says(marked), clean])).toMatchObject({ code: 0 });
    expect(await stored()).toMatchObject([{ floorPlan: null, shown: {} }, { floorPlan: null, shown: null }]);

    const { code, printed, requests } = await walls(plans());
    expect(code).toBe(0);
    expect(requests).toMatchObject([{ once: true, tools: [{ name: 'record_plan' }], images: [{}, {}, {}, {}, {}] }]);
    // The letter that tells of the secret door is there.
    const image = await loadImage(requests[0]?.images?.[0]?.data ?? '');
    const ctx = createCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height / 2);
    expect(data.some((value, i) => i % 4 === 0 && value > 130 && data[i + 1]! < 60 && data[i + 2]! < 60)).toBe(true);

    const [a, b] = await stored();
    expect(a?.floorPlan).toBeNull();
    expect(b?.floorPlan?.doors[0]).toMatchObject({ kind: 'secret', from: { x: expect.closeTo(PLAN.doors[0]!.from.x, 6) as number } });
    expect(wallsOf(a)).toMatchObject({ of: b?.hash, doors: [], secrets: [{}], rooms: [{ label: '1' }, { label: '2' }] });
    // Either room may be the one that the secret door hides.
    expect(wallsOf(a)).not.toHaveProperty('start');
    expect([a?.planOf, b?.planOf]).toEqual([b?.hash, null]);
    expect(printed).toEqual(expect.arrayContaining([
      'Walls: 1 map to be asked about by some-model, once and sent as 5 images. Expected: about 13000 tokens in and 10000 out (6000 to 13400).',
      'Asked about 1 of 1.',
      'Walls and doors: 1 map can be shown with them.',
    ]));
    expect(printed.at(-1)).toMatch(/^Tokens used/);
  });

  it('asks nothing again, and makes the walls again only if something changed', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    await walls(plans());
    const [first] = await stored();
    expect(await walls()).toMatchObject({ code: 0, requests: [] });
    const again = await run([]);
    expect(again).toMatchObject({ code: 0, requests: [] });
    expect(again.printed).toContain('Walls and doors: 1 map can be shown with them.');
    expect(await stored()).toEqual([first]);

    await change(first!, { lines: [] });
    await run([]);
    expect(wallsOf((await stored())[0])?.lines).toEqual([]);
    await change(first!, { from: 'earlier' });
    expect(await run([])).toMatchObject({ requests: [] });
    expect(await stored()).toEqual([first]);
  });

  it('is never done without being asked for', async () => {
    put('a.png', hall());
    const { requests, printed } = await run([says(), clean, plans()]);
    expect(requests).toHaveLength(2);
    expect(printed.join()).not.toMatch(/wall/i);
  });

  it('looks at and checks nothing else, and says so', async () => {
    put('a.png', hall());
    await run([says(), [{ fail: 'SECRET' }]]);
    put('b.png', hall({ rooms: [A] }));
    const { requests, printed } = await walls(says(), clean);
    expect(requests).toEqual([]);
    expect(printed[0]).toMatch(/1 was looked at before, 1 was not and is left out of this run\.$/);
    expect(printed).toContain('Walls: 0 maps to be asked about.');
  });

  it.each([
    ['has squares of 30 feet', { feetPerSquare: 30, gridDrawn: true }],
    ['has squares of nobody knows how many feet', { feetPerSquare: null }],
    ['shows no inside', { description: 'Two mushrooms in a hallowed forest' }],
    ['is not fit for players', { playersMaySee: false }],
  ])('leaves out a map that %s', async (_case, said) => {
    put('a.png', hall());
    await run([says(said), [{ tool: 'record_check', input: { playersMaySee: !('playersMaySee' in said), marks: [] } }]]);
    expect((await walls(plans())).requests).toEqual([]);
  });

  it('asks about each floor of a house, which look alike in small', async () => {
    for (const floor of [1, 2]) writeFileSync(join(folder, `${floor}.png`), testPlan(floor, { grid: 72 }));
    await run([says({ description: 'A house' }), says({ description: 'Upstairs' }), clean, clean]);
    expect((await walls(plans(NO_PLAN), plans(NO_PLAN))).requests).toHaveLength(2);
    expect(await stored()).toMatchObject([{ floorPlan: NO_PLAN }, { floorPlan: NO_PLAN }]);
  }, 40_000);

  it('counts what it would ask without asking or changing anything', async () => {
    put('a.png', hall());
    put('b.png', hall({ letter: S }));
    put('c.png', hall({ rooms: [A, B, [2, 9, 15, 13]] }));
    await run([says(), says(marked), says(), clean, clean]);
    const before = await stored();
    const counted = await run([plans()], { flags: ['--walls', '--count'] });
    expect(counted).toMatchObject({ code: 0, requests: [] });
    expect(counted.printed).toContain('Walls: 2 maps to be asked about by some-model, each once and sent as 5 images. Expected: about 26000 tokens in and 20000 out (12000 to 26800).');
    expect(counted.printed.at(-1)).toBe('Only counted: nothing was sent and nothing was changed.');
    expect(await stored()).toEqual(before);

    const limited = await run([plans()], { flags: ['--at-most=1', '--walls'] });
    expect(limited.requests).toHaveLength(1);
    expect(limited.printed).toContain('Walls: 2 maps to be asked about, at most 1 of them in this run, by some-model, each once and sent as 5 images. Expected: about 13000 tokens in and 10000 out (6000 to 13400).');
    expect((await run([], { flags: ['--walls', '--count'] })).printed.join()).toMatch(/Walls: 1 map to be asked about/);
  }, 40_000);

  it('does not ask twice about a map on which walls make no sense', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    const { printed } = await walls(plans(NO_PLAN));
    expect(printed).toContain('Walls and doors: 0 maps can be shown with them. 1 has no place for them.');
    expect((await walls(plans())).requests).toEqual([]);
    expect(problemOf((await stored())[0])).toBe('no inside');
  });

  it('says how many maps have ways that they do not show, and has each made as a secret door is', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    const { code, printed } = await walls(plans({ ...PLAN, doors: [] }));
    expect(code).toBe(0);
    expect(printed).toContain('Walls and doors: 1 map can be shown with them. On 1 of them the DM is told of ways that the map does not show.');
    const [row] = await stored();
    expect(wallsOf(row)).toMatchObject({ doors: [], secrets: [], ways: [{ between: ['1', '2'] }] });
  });

  it('shows a map without walls when they fail the check, says so, and does not try again', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    const bad = await walls(plans({ ...PLAN, doors: [{ ...PLAN.doors[0]!, from: { x: 10, y: 10 }, to: { x: 10, y: 50 } }] }));
    expect(bad.code).toBe(0);
    expect(bad.printed).toContain('Walls and doors: 0 maps can be shown with them. 1 failed the check and is shown without (1 with doors that lead nowhere).');
    const [row] = await stored();
    expect(row?.shown?.file).toBeTruthy();
    expect(problemOf(row)).toBe('doors');
    await change(row!, { problem: 'leaks' });
    await run([]);
    expect(problemOf((await stored())[0])).toBe('leaks');
  });

  it.each([['walls', PLAN], ['no place for walls', NO_PLAN]])('keeps %s, and does not ask again, while the version that was asked about is not there', async (_case, plan) => {
    put('a.png', hall());
    put('b.png', hall({ letter: S }));
    await run([says(), says(marked), clean]);
    await walls(plans(plan));
    const [before] = await stored();
    expect(before?.shown?.walls).toBeDefined();
    rmSync(join(folder, 'b.png'));
    expect((await walls(plans())).requests).toEqual([]);
    expect((await stored())[0]).toEqual(before);
  });

  it('takes walls away whose answer was taken away', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    await walls(plans());
    const [row] = await stored();
    await connection.db.execute(sql`update adventure_maps set floor_plan = null`);
    await run([]);
    expect((await stored())[0]?.shown).not.toHaveProperty('walls');
    expect((await stored())[0]?.shown?.file).toBe(row?.shown?.file);
  });

  it('asks about a picture in a PDF that was not looked at, as it is there without its marks', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    writeFileSync(join(folder, 'SECRET.pdf'), testPdf([{ images: [await testImage(hall({ letter: S }).toBuffer('image/png'), [300, 0, 0, 240, 50, 50])] }]));
    const { requests } = await walls(plans());
    expect(requests).toHaveLength(1);
    const [row] = await stored();
    expect(row?.floorPlan).not.toBeNull();
    expect(wallsOf(row)).toMatchObject({ of: row?.hash, secrets: [{}] });
    expect((await walls(plans())).requests).toEqual([]);
  }, 40_000);
});

describe('an answer that was paid for', () => {
  /** Two versions with walls, the second of which was asked about. */
  async function answered() {
    put('a.png', hall());
    put('b.png', hall({ letter: S }));
    await run([says(), says(marked), clean]);
    await walls(plans());
    return stored();
  }

  it('is not paid for again when the version with it is gone and the walls of the others with it', async () => {
    const [a, b] = await answered();
    rmSync(join(folder, 'b.png'));
    await connection.db.execute(sql`update adventure_maps set shown = null where hash = ${a!.hash}`);
    expect((await walls(plans())).requests).toEqual([]);
    // It had walls, so it is not shown without.
    expect((await stored())[0]?.shown).toBeNull();
    // It is there again, and serves both.
    put('b.png', hall({ letter: S }));
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(wallsOf((await stored())[0])).toMatchObject({ of: b!.hash });
  }, 40_000);

  it('is not paid for again when a version cannot be compared with it, and other maps are asked about all the same', async () => {
    const [a, b] = await answered();
    put('c.png', hall({ rooms: [A, B, [2, 9, 15, 13]] }));
    await run([says(), clean]);
    await connection.db.execute(sql`update adventure_maps set plan_of = null`);
    // It is gone once the folder was read.
    const { db, done } = whenSaving(() => rmSync(join(folder, 'b.png'), { force: true }));
    const { code, requests, printed } = await run([plans()], { flags: ['--walls'], open: () => Promise.resolve({ db, close: () => Promise.resolve() }) });
    expect(done()).toBe(true);
    expect(code).toBe(1);
    expect(requests).toHaveLength(1);
    expect(printed.join()).toMatch(/1 map was left out/);
    const now = await stored();
    expect(now[2]?.floorPlan).not.toBeNull();
    expect(now[0]?.shown).toEqual(a?.shown);
    expect(now[1]?.floorPlan).toEqual(b?.floorPlan);
  }, 40_000);

  it('is never overwritten by a run that does not know of it, nor are newer walls', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    const [before] = await stored();
    await walls(plans());
    const [after] = await stored();
    await store().saveMap(await adventure(), { ...before!, place: 'Other' });
    expect(await stored()).toEqual([{ ...after!, place: 'Other' }]);
    const older = { ...after!.shown!, walls: { of: 'x', from: 'x', problem: 'leaks' as const } };
    await store().saveMap(await adventure(), { ...after!, shown: older });
    expect((await stored())[0]?.shown).toEqual(after?.shown);
    // Walls are in squares, so they go when those are others, and are not put on others.
    await store().saveMap(await adventure(), { ...after!, shown: { ...after!.shown!, columns: 9 } });
    expect((await stored())[0]?.shown).toEqual({ ...before!.shown!, columns: 9 });
    await store().saveWalls(await adventure(), after!.hash, after!.shown!.walls!, after!.shown!);
    expect((await stored())[0]?.shown).not.toHaveProperty('walls');
  });

  it('keeps its walls when an ordinary run is stopped', async () => {
    const before = await answered();
    const early = new AbortController();
    early.abort();
    expect(await run([], { signal: early.signal })).toMatchObject({ code: 1 });
    expect(await stored()).toEqual(before);
    // While it saves the maps, or makes their copies.
    for (const at of [1, 2, 3]) {
      const stop = new AbortController();
      const { db } = whenSaving(() => stop.abort(), at);
      await run([], { signal: stop.signal, open: () => Promise.resolve({ db, close: () => Promise.resolve() }) });
      expect(await stored()).toEqual(before);
    }
  }, 40_000);

  it.each([['is stopped', false], ['fails', true]])('serves a map in its old squares or in its new ones, also when the run %s at any save', async (_case, isFailing) => {
    const before = await answered();
    // Half as large as they are drawn.
    writeFileSync(join(root, 'corrections.json'), JSON.stringify(Object.fromEntries(before.map(({ hash }) => [hash, { grid: { size: 1_000 / 48, x: 0, y: 0 } }]))));
    const between = [];
    for (let at = 1; ; at++) {
      const stop = new AbortController();
      const { db, done } = whenSaving(() => {
        if (isFailing) throw new Error('SECRET');
        stop.abort();
      }, at, isFailing);
      await run([], { signal: stop.signal, open: () => Promise.resolve({ db, close: () => Promise.resolve() }) });
      if (!done()) break;
      between.push((await stored())[0]?.shown);
      expect(readdirSync(join(root, 'kept'))).toContain(between.at(-1)?.file);
    }
    const now = (await stored())[0]?.shown;
    expect(now).toMatchObject({ columns: 48, walls: { rooms: [{}, {}] } });
    expect(between.length).toBeGreaterThan(2);
    for (const shown of between) expect([before[0]?.shown, now]).toContainEqual(shown);
  }, 60_000);

  it('holds a map back whose squares are others now while the walls for them cannot be made', async () => {
    const [a, b] = await answered();
    rmSync(join(folder, 'b.png'));
    const file = join(root, 'corrections.json');
    writeFileSync(file, JSON.stringify({ [a!.hash]: { grid: { size: 1_000 / 48, x: 0, y: 0 } } }));
    const { printed } = await run([]);
    const number = (await store().numbers(await adventure())).get(a!.hash);
    expect(printed).toContain(`Held back: 1 map whose walls could not be made for its squares as they are now (number ${number}). That needs the picture that was asked about, or "walls": false (see the README).`);
    expect((await stored())[0]?.shown).toBeNull();
    put('b.png', hall({ letter: S }));
    await run([]);
    expect(wallsOf((await stored())[0])).toMatchObject({ of: b!.hash });
    // Or a person wants it without.
    rmSync(join(folder, 'b.png'));
    writeFileSync(file, JSON.stringify({ [a!.hash]: { walls: false } }));
    await run([]);
    expect((await stored())[0]?.shown).toMatchObject({ columns: 24 });
    expect((await stored())[0]?.shown).not.toHaveProperty('walls');
  }, 60_000);

  it('is asked for by one run at a time', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    const other = await holdAlone(loadTestDatabaseUrl(process.env));
    const { code, printed, requests } = await walls(plans());
    expect(code).toBe(1);
    expect(requests).toEqual([]);
    expect(printed).toEqual([expect.stringMatching(/another .*adventure:maps.* is running/i)]);
    expect((await run([])).code).toBe(1);
    // To count changes nothing.
    expect((await run([], { flags: ['--walls', '--count'] })).code).toBe(0);
    await other!();
    expect((await walls(plans())).code).toBe(0);
    // It is let go of at the end.
    expect((await run([])).code).toBe(0);
  });

  it('can be asked for again when the run before was killed', async () => {
    const url = loadTestDatabaseUrl(process.env);
    await holdAlone(url);
    expect(await holdAlone(url)).toBeUndefined();
    // As the end of a process does, its connection ends without a word.
    await connection.db.execute(sql`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and pid <> pg_backend_pid()`);
    let again = await holdAlone(url);
    for (let i = 0; i < 20 && !again; i++) {
      await new Promise((done) => setTimeout(done, 50));
      again = await holdAlone(url);
    }
    expect(again).toBeDefined();
    await again!();
  });
});

it('leaves a map without walls when the file with corrections says so, and gives them back without asking', async () => {
  put('a.png', hall());
  put('b.png', hall({ letter: S }));
  await run([says(), says(marked), clean]);
  const [a] = await stored();
  const file = join(root, 'corrections.json');
  writeFileSync(file, JSON.stringify({ [a!.hash]: { walls: false } }));
  expect((await run([], { flags: ['--walls', '--count'] })).printed.join()).toMatch(/Walls: 0 maps to be asked about/);
  expect((await walls(plans())).requests).toEqual([]);
  rmSync(file);
  await walls(plans());
  const before = await stored();
  expect(wallsOf(before[0])).toBeDefined();

  // Also when it is said of the other version.
  writeFileSync(file, JSON.stringify({ [before[1]!.hash]: { walls: false } }));
  const { code, printed } = await run([]);
  expect(code).toBe(0);
  expect(printed).toContain('Walls and doors: 0 maps can be shown with them. 1 is shown without by hand.');
  const now = await stored();
  expect(now[0]?.shown).toEqual({ ...before[0]!.shown!, walls: undefined });
  expect(now[1]?.floorPlan).toEqual(before[1]?.floorPlan);
  rmSync(file);
  expect(await run([])).toMatchObject({ code: 0, requests: [] });
  expect(await stored()).toEqual(before);
}, 40_000);

it.each([5, 10])('leaves a map with squares of %d feet without walls while a person says that it is only to look at, and gives them back without asking', async (feet) => {
  put('a.png', hall());
  const file = join(root, 'corrections.json');
  await run([says({ feetPerSquare: feet }), clean]);
  await walls(plans());
  const before = await stored();
  expect(wallsOf(before[0])).toBeDefined();
  writeFileSync(file, JSON.stringify({ [before[0]!.hash]: { use: 'picture' } }));
  expect(await run([])).toMatchObject({ code: 0, requests: [] });
  const [now] = await stored();
  expect(now).toMatchObject({ floorPlan: {}, shown: { use: 'picture' } });
  expect(now!.shown).not.toHaveProperty('walls');
  // Nor is it asked about.
  expect((await run([], { flags: ['--walls', '--count'] })).printed.join()).toMatch(/Walls: 0 maps to be asked about/);
  rmSync(file);
  expect(await run([])).toMatchObject({ code: 0, requests: [] });
  expect(await stored()).toEqual(before);
}, 40_000);

describe('a map that a person gives the walls of another picture', () => {
  const file = () => join(root, 'corrections.json');
  const give = (hash: string, from: string) => writeFileSync(file(), JSON.stringify({ [hash]: { walls: { from } } }));

  it('has them with what is hidden in them, without asking, until the entry is taken out', async () => {
    const one = testFloorPlan([{ box: A, label: '1' }], []);
    put('a.png', testRooms({ rooms: [A], scale: SCALE, lines: true }));
    await run([says(), clean]);
    await walls(plans(one));
    // Larger, and of another colour, so that code does not take it for the same.
    put('b.png', testRooms({ rooms: [A, B], scale: 2 * SCALE, lines: true, ground: '#b8d8f4' }));
    await run([says(), clean]);
    await walls(plans());
    const before = await stored();
    const [a, b] = before;
    expect([wallsOf(a)?.of, wallsOf(b)?.of]).toEqual([a!.hash, b!.hash]);

    give(a!.hash, b!.hash);
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    const [now, other] = await stored();
    expect(wallsOf(now)).toMatchObject({ of: b!.hash, secrets: [{}], rooms: [{ label: '1' }, { label: '2' }] });
    expect(Math.max(...wallsOf(now)!.lines.flatMap(([x1, , x2]) => [x1, x2]))).toBeCloseTo(15, 0);
    expect([now?.floorPlan, other]).toEqual([a?.floorPlan, b]);
    rmSync(file());
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(await stored()).toEqual(before);
  }, 60_000);

  it('stays as it is, without walls, while the other picture is not there, but not in other squares', async () => {
    put('b.png', testRooms({ rooms: [A, B], scale: 2 * SCALE, lines: true, ground: '#b8d8f4' }));
    await run([says(), clean]);
    await walls(plans());
    put('a.png', hall({ rooms: [A] }));
    await run([says(), clean]);
    const before = await stored();
    const [b, a] = before;
    expect(a).toMatchObject({ floorPlan: null, shown: { columns: 24 } });
    expect(a?.shown).not.toHaveProperty('walls');
    rmSync(join(folder, 'b.png'));
    await run([]);
    const without = await stored();

    give(a!.hash, b!.hash);
    const { printed } = await run([]);
    expect(await stored()).toEqual(without);
    expect(without[1]).toEqual(a);
    expect(printed.join()).toMatch(/not in this run/);
    expect(printed.join()).not.toMatch(/Held back/);
    writeFileSync(file(), JSON.stringify({ [a!.hash]: { walls: { from: b!.hash }, grid: { size: 1_000 / 48, x: 0, y: 0 } } }));
    expect((await run([])).printed.join()).toMatch(/Held back/);
    expect((await stored())[1]?.shown).toBeNull();
  }, 60_000);

  it('is refused by number before anything is changed, if that cannot be right', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    await walls(plans());
    const before = await stored();
    const [row] = before;
    const number = (await store().numbers(await adventure())).get(row!.hash);
    for (const [from, why] of [[row!.hash, /itself/], ['ab'.repeat(32), /no answer/]] as const) {
      give(row!.hash, from);
      const { code, printed } = await run([]);
      expect(code).toBe(1);
      expect(printed.join()).toMatch(why);
      expect(printed.join()).toContain(`number ${number} `);
      expect(await stored()).toEqual(before);
    }
    // One of another adventure is none of this one's business.
    give('cd'.repeat(32), 'ab'.repeat(32));
    expect((await run([])).code).toBe(0);
  }, 40_000);
});

describe('buildings that are seen from the roof', () => {
  // Nothing says that there is open ground around them, so it could be a dungeon of which the doors were missed.
  const houses = testFloorPlan([[2, 2, 6, 5], [10, 2, 14, 6], [3, 9, 7, 13], [12, 9, 18, 13]].map((box, i) => ({ box: box as Box, plan: i + 1 })));
  const village = () => testRooms({ rooms: [[2, 2, 6, 5], [10, 2, 14, 6], [3, 9, 7, 13], [12, 9, 18, 13]], scale: SCALE, lines: true, rock: '#7a8a5a', ground: '#4a2a1a' });

  it('are solid once a person says so, without asking again, and are named by number before', async () => {
    put('a.png', village());
    await run([says(), clean]);
    const { printed } = await walls(plans(houses));
    const [row] = await stored();
    expect(problemOf(row)).toBe('cut off');
    const number = (await store().numbers(await adventure())).get(row!.hash);
    expect(printed.join('\n')).toContain(`seen from the roof: number ${number}.`);
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [row!.hash]: { walls: 'solid' } }));
    const { requests, printed: after } = await run([]);
    expect(requests).toEqual([]);
    expect(after).toContain('Walls and doors: 1 map can be shown with them. 1 of them has buildings that are solid.');
    expect(wallsOf((await stored())[0])).toMatchObject({ solid: true, doors: [], secrets: [] });
  });
});

it('gives a map the walls of the same without a grid, when a model saw no rooms on the one with it', async () => {
  put('a.png', hall({ rooms: [A, B, GAP] }));
  await run([says(), clean]);
  await walls(plans(NO_PLAN));
  expect(problemOf((await stored())[0])).toBe('no inside');
  put('b.png', hall({ rooms: [A, B, GAP], lines: false }));
  await run([says({ gridDrawn: false }), clean]);
  await walls(plans());
  const rows = await stored();
  expect(rows.map(wallsOf).filter(Boolean)).toHaveLength(2);
  // What was paid for stays.
  expect(rows.map(({ floorPlan }) => floorPlan?.inside)).toEqual([false, true]);
}, 40_000);

describe('the count', () => {
  it('has the maps whose copy is only made when the run begins, as that asks about them', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    // A person gave something to be painted over, so the copy goes and another is made.
    const [row] = await stored();
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [row!.hash]: { marks: { circles: [{ x: 950, y: 950, radius: 10 }] } } }));
    const before = await stored();
    const files = readdirSync(join(root, 'kept'));
    const counted = await run([], { flags: ['--walls', '--count'] });
    expect(counted.printed.join()).toMatch(/Walls: 1 map to be asked about/);
    expect(await stored()).toEqual(before);
    expect(readdirSync(join(root, 'kept'))).toEqual(files);
    expect((await walls(plans())).requests).toHaveLength(1);
  });

  it('leaves out one whose copy would be refused then', async () => {
    put('a.png', hall());
    await run([says(), clean]);
    const [row] = await stored();
    // More squares than a scene can have.
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [row!.hash]: { feet: 10, grid: { size: 4, x: 0, y: 0 } } }));
    expect((await run([], { flags: ['--walls', '--count'] })).printed.join()).toMatch(/Walls: 0 maps to be asked about/);
    expect((await walls(plans())).requests).toEqual([]);
  });
});

describe('when asking goes wrong', () => {
  /** Maps that are each another place. */
  async function several(count: number) {
    for (let i = 0; i < count; i++) put(`${i}.png`, hall({ rooms: [A, B, [2, 9, 4 + 2 * i, 13]] }));
    await run([...Array.from({ length: count }, () => says()), ...Array.from({ length: count }, () => clean)]);
  }

  it('goes on after a failure, says only its kind, and asks again the next time', async () => {
    await several(2);
    const { code, printed } = await walls([{ fail: 'SECRET' }], plans());
    expect(code).toBe(1);
    expect(printed.filter((line) => /could not be read/.test(line))).toEqual([expect.stringMatching(/^Picture [12] of 2 could not be read \(Error\)\.$/)]);
    expect((await stored()).filter(({ floorPlan }) => floorPlan)).toHaveLength(1);
    expect((await walls(plans())).requests).toHaveLength(1);
  }, 40_000);

  it('asks about three at a time, stores each answer as it comes, and keeps them when it is stopped', async () => {
    await several(5);
    const stop = new AbortController();
    const fake = createFakeProvider([plans(), plans(), plans(), plans(), plans()]);
    let [now, most, calls] = [0, 0, 0];
    const provider: DmProvider = {
      name: 'fake',
      run: async (request) => {
        most = Math.max(most, ++now);
        const call = ++calls;
        try {
          while (calls < 3) await new Promise((done) => setTimeout(done, 5));
          if (call === 1) return await fake.run(request);
          while (!(await stored()).some(({ floorPlan }) => floorPlan)) await new Promise((done) => setTimeout(done, 5));
          stop.abort();
          return await fake.run(request);
        } finally {
          now--;
        }
      },
    };
    const { code, printed } = await run([], { flags: ['--walls'], provider, signal: stop.signal });
    expect(code).toBe(1);
    expect(most).toBe(3);
    expect(printed.join()).toMatch(/Stopped\. What was read is kept/);
    expect((await stored()).filter(({ floorPlan }) => floorPlan)).toHaveLength(1);
    // The next run makes the walls of it.
    await run([]);
    expect((await stored()).filter((row) => row.shown?.walls)).toHaveLength(1);
  }, 60_000);

  it('ends the run when an answer cannot be stored', async () => {
    await several(4);
    let asked = false;
    const db = new Proxy(connection.db, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (key === 'insert' && asked) return () => { throw Object.assign(new Error('SECRET'), { code: '57P01' }); };
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      },
    });
    const fake = createFakeProvider([plans(), plans(), plans(), plans()]);
    const provider: DmProvider = { name: 'fake', run: (request) => { asked = true; return fake.run(request); } };
    const { code, printed } = await run([], { flags: ['--walls'], provider, open: () => Promise.resolve({ db, close: () => Promise.resolve() }) });
    expect(code).toBe(1);
    expect(fake.requests.length).toBeLessThanOrEqual(3);
    expect(printed.at(-2)).toMatch(/could not be stored \(57P01\)\. Stopped, so that no more is paid for\./);
    expect(printed.at(-1)).toMatch(/^Tokens used/);
  }, 40_000);
});

it('fits the walls to a version that is larger and cut at its first line', async () => {
  const canvas = hall({ rooms: [A, B, GAP] });
  put('a.png', canvas);
  await run([says(), clean]);
  const [row] = await stored();
  // As a person may put the grid right: squares of the same size that begin a quarter of one further on.
  writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [row!.hash]: { grid: { size: 1_000 / 24, x: 250 / 24, y: 0 } } }));
  await walls(plans());
  const [cut] = await stored();
  expect(cut?.shown).toMatchObject({ columns: expect.closeTo(23.75, 2) as number, crop: [18, 0] });
  const made = wallsOf(cut)!;
  expect(made.secrets[0]!.door[0]).toBeCloseTo(8.25, 1);
  expect(Math.min(...made.lines.map(([x]) => x))).toBeCloseTo(1.75, 1);
  expect(readFileSync(join(root, 'kept', cut!.shown!.file)).length).toBeGreaterThan(0);
}, 40_000);
