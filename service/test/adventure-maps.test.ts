import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type MapsRun, runMaps } from '../src/adventure/maps';
import type { Marks } from '../src/adventure/paint-out';
import { decode } from '../src/adventure/picture';
import { type MadeUp, NO_MARKS, testMap, testPlan } from '../src/adventure/test-map';
import { testImage, testPdf } from '../src/adventure/test-pdf';
import { loadTestDatabaseUrl } from '../src/config';
import { adventureStore } from '../src/db/adventures';
import { holdAlone } from '../src/db/lock';
import { migrateDatabase } from '../src/db/migrate';
import { type FakeStep, createFakeProvider } from '../src/dm/providers/fake';
import type { DmProvider } from '../src/dm/providers/types';
import { withoutMetadata } from '../src/maps/picture';
import { openEmptyTestDatabase } from './database';

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let root: string;
let folder: string;
let pictures: string;
beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());
beforeEach(async () => {
  await connection.db.execute(sql`truncate adventures cascade`);
  root = mkdtempSync(join(tmpdir(), 'dungeon-maps-'));
  folder = join(root, 'SECRET-Tale');
  pictures = join(root, 'kept', 'here');
  mkdirSync(join(folder, 'sub'), { recursive: true });
  await store().replace('SECRET-Tale', [{ path: 'book.pdf', hash: 'h1', pages: 1, role: 'book', sections: [] }]);
});
afterEach(() => rmSync(root, { recursive: true }));

const store = () => adventureStore(connection.db);
const stored = async (name = 'SECRET-Tale') => store().maps((await store().find(name)) ?? 0);
/** By which a person finds them in the database. */
const numbers = async () => [...(await store().numbers((await store().find('SECRET-Tale')) ?? 0)).values()].sort((a, b) => a - b);
const put = (name: string, made: MadeUp = {}) => {
  const data = testMap(made);
  writeFileSync(join(folder, name), data);
  return createHash('sha256').update(data).digest('hex');
};

/** Of a map without a scale, which is shown to look at. */
const SAID = { isMap: true, area: null, playersMaySee: true, gridDrawn: false, feetPerSquare: null, place: 'SECRET mill', description: 'SECRET river', marks: NO_MARKS };
const says = (more: object = {}): FakeStep[] => [{ tool: 'record_picture', input: { ...SAID, ...more } }, { text: 'SECRET done' }];

/** What a look at a map that was painted over says. */
const checks = (playersMaySee: boolean, ...marks: object[]): FakeStep[] => [{ tool: 'record_check', input: { playersMaySee, marks } }, { text: 'SECRET done' }];

async function run(script: FakeStep[][], { argv = [folder], provider, env = {}, signal, open }: { argv?: string[]; provider?: DmProvider; env?: Record<string, string>; signal?: AbortSignal; open?: MapsRun['open'] } = {}) {
  const fake = createFakeProvider(script);
  const printed: string[] = [];
  const code = await runMaps({
    argv,
    cwd: root,
    env: { DATABASE_URL: loadTestDatabaseUrl(process.env), GM_MODEL: 'some-model', ...env },
    pictures,
    corrections: join(root, 'corrections.json'),
    provider: provider ?? fake,
    signal,
    saveWaitMs: 1,
    ...(open && { open }),
    log: (line) => printed.push(line),
    fail: (line) => printed.push(line),
  });
  const said = printed.join('\n');
  expect(said).not.toMatch(/SECRET/);
  return { code, printed, said, requests: fake.requests };
}

const circle = (x: number, y: number): Marks => ({ ...NO_MARKS, circles: [{ x, y, radius: 15 }] });

describe('reading the maps of an adventure', () => {
  it('has the model look at each picture, check each map, and keeps what it said, what was measured and a copy', async () => {
    const plain = put('a-SECRET.png', { width: 2_000, height: 1_600 });
    const gridded = put('sub/b.PNG', { width: 2_000, height: 1_600, grid: 144, from: 60 });
    writeFileSync(join(folder, 'c.png'), readFileSync(join(folder, 'sub/b.PNG')));
    writeFileSync(join(folder, 'notes.txt'), 'SECRET');

    const { code, printed, requests } = await run([says(), says({ gridDrawn: true, feetPerSquare: 10 }), checks(true), checks(true)]);
    expect(code).toBe(0);
    expect(printed[0]).toBe('3 pictures found, 3 in files and 0 in PDF files: 1 is there twice, 0 were looked at before, 2 to be looked at by some-model, each once and sent as 1 image.');
    expect(printed[1]).toBe('Each map is then checked before it can be shown, sent as 5 images. What is found on it for the DM is painted over and the map checked again, up to 3 checks in all. 0 maps wait for that from before.');
    expect(printed).toEqual(expect.arrayContaining(['Looked at 2 of 2.', '2 maps to be checked.', 'Checked 2 of 2.', 'Kept: 2 pictures, 2 of them maps. 2 maps can be shown, 0 of them painted over.']));
    expect(printed.at(-1)).toMatch(/^Tokens used: \d+ in, \d+ out, 0 read from the cache, 0 written to it\.$/);

    const rows = await stored();
    expect(rows).toMatchObject([
      { hash: plain, inPdf: false, used: true, width: 2_000, height: 1_600, grid: null, isMap: true, forPlayers: true, clean: true, place: 'SECRET mill', description: 'SECRET river', feet: null, marks: [NO_MARKS, NO_MARKS] },
      // Kept no finer than a scene needs.
      { hash: gridded, width: 1_000, height: 800, grid: { size: 72, x: 30, y: 30 }, clean: true, gridDrawn: true, feet: 10 },
    ]);
    // The squares of the version with a grid begin at the edge of both.
    // Those are 10 feet, so each is two by two of those that a person fills.
    expect(rows[0]?.shown).toMatchObject({ columns: 1_940 / 72, rows: 1_540 / 72, feet: 5, drawn: 10, use: 'play', crop: [60, 60] });
    expect(rows[1]?.shown).toMatchObject({ columns: 970 / 36, feet: 5, drawn: 10, crop: [30, 30] });
    expect(readdirSync(pictures).sort()).toEqual(rows.map(({ shown }) => shown?.file).sort());
    expect(await loadImage(readFileSync(join(pictures, rows[0]?.shown?.file ?? '')))).toMatchObject({ width: 1_940, height: 1_540 });

    // The version without a grid is checked first.
    expect(requests.map(({ images = [], tools }) => [tools[0]?.name, images.length])).toEqual([['record_picture', 1], ['record_picture', 1], ['record_check', 5], ['record_check', 5]]);
    expect(requests[0]).toMatchObject({ model: 'some-model', images: [{ mediaType: 'image/jpeg' }] });
    expect(await loadImage(requests[0]?.images?.[0]?.data ?? '')).toMatchObject({ width: 1_568, height: 1_254 });
  });

  it('shows nothing that the first look passed until it was checked, and paints over what the check finds', async () => {
    put('a.png');
    const first = await run([says(), [{ fail: 'SECRET' }]]);
    expect(first.code).toBe(1);
    expect(await stored()).toMatchObject([{ forPlayers: true, clean: false, shown: null }]);
    expect(existsSync(pictures)).toBe(false);
    // Only the check is asked for again.
    const second = await run([checks(false, { picture: 'whole', ...circle(500, 500) }), checks(true)]);
    expect(second.requests.map(({ tools }) => tools[0]?.name)).toEqual(['record_check', 'record_check']);
    expect(second.printed).toContain('Kept: 1 picture, 1 of them maps. 1 map can be shown, 1 of them painted over.');
    expect(readdirSync(pictures)).toEqual([(await stored())[0]?.shown?.file]);
  });

  it.each([0.004, 0.007])('offers each floor of a house whose inner walls are %d of its width', async (wall) => {
    for (const floor of [1, 2, 3]) writeFileSync(join(folder, `${floor}.png`), testPlan(floor, { wall }));
    const { printed } = await run([says(), says(), says(), checks(true), checks(true), checks(true)]);
    expect(printed).toContain('Kept: 3 pictures, 3 of them maps. 3 maps can be shown, 0 of them painted over.');
    expect(new Set((await stored()).map(({ shown }) => shown?.file)).size).toBe(3);
  }, 30_000);

  it.each([0.004, 0.007])('paints over a marked floor though another one is there for players, with walls of %d', async (wall) => {
    writeFileSync(join(folder, '1.png'), testPlan(1, { wall }));
    writeFileSync(join(folder, '2.png'), testPlan(2, { wall, mark: 'A1' }));
    const { printed, requests } = await run([says(), says({ playersMaySee: false, marks: circle(262, 293) }), checks(true), checks(true)]);
    expect(requests).toHaveLength(4);
    expect(printed).toContain('Kept: 2 pictures, 2 of them maps. 2 maps can be shown, 1 of them painted over.');
  }, 30_000);

  it('does not paint over a marked map when the same without marks is there', async () => {
    writeFileSync(join(folder, '1.png'), testPlan(1, { mark: 'A1' }));
    writeFileSync(join(folder, '2.png'), testPlan(1));
    const { printed, requests } = await run([says({ playersMaySee: false, marks: circle(262, 293) }), says(), checks(true), checks(true)]);
    expect(requests).toHaveLength(3);
    expect(printed).toContain('Not painted over: 1 map that is there without its marks.');
    expect(printed.join()).not.toMatch(/could not be made fit/);
    expect(await stored()).toMatchObject([{ clean: false, shown: null }, { clean: true }]);
  }, 30_000);

  it('keeps a picture that needs nothing cut off as it is, but for what is written into it', async () => {
    put('a.png');
    await run([says(), checks(true)]);
    const [file = ''] = readdirSync(pictures);
    expect(file).toBe(`${createHash('sha256').update(readFileSync(join(pictures, file))).digest('hex')}.png`);
    expect(readFileSync(join(pictures, file))).toEqual(withoutMetadata(readFileSync(join(folder, 'a.png'))));
  });

  it('asks nothing of what was looked at before, and makes a copy again that is gone', async () => {
    put('a.png');
    await run([says(), checks(true)]);
    const [file = ''] = readdirSync(pictures);
    rmSync(join(pictures, file));
    const again = await run([]);
    expect(again).toMatchObject({ code: 0, requests: [] });
    expect(again.printed[0]).toBe('1 picture found, 1 in files and 0 in PDF files: 0 are there twice, 1 was looked at before, 0 to be looked at.');
    expect(again.said).not.toMatch(/Tokens/);
    expect(readdirSync(pictures)).toEqual([file]);
    expect(await stored()).toHaveLength(1);
  });

  it('goes on after a failure, says only its kind, and reads what failed the next time', async () => {
    for (const [i, name] of ['a', 'b', 'c', 'd', 'e'].entries()) put(`${name}-SECRET.png`, { seed: i + 1 });
    writeFileSync(join(folder, 'f.png'), 'SECRET words');
    const first = await run([
      says(),
      [{ fail: 'SECRET quoted' }],
      [{ text: 'SECRET: it is a mill, and players may see it' }],
      [{ tool: 'record_picture', input: { ...SAID, playersMaySee: 'SECRET' } }],
      says(),
      checks(true),
      checks(true),
    ]);
    expect(first.code).toBe(1);
    expect(first.printed).toEqual(expect.arrayContaining([
      'Picture 2 of 6 could not be read (Error).',
      'Picture 3 of 6 could not be read (the model did not give its answer as asked).',
      'Picture 4 of 6 could not be read (the model did not give its answer as asked).',
      'Picture 6 of 6 could not be read (TypeError).',
      '4 failures. Run the command again to try once more what failed; the rest is kept.',
    ]));
    expect(first.requests).toHaveLength(7);
    expect(await stored()).toHaveLength(2);

    const second = await run([says(), says(), says(), checks(true), checks(true), checks(true)]);
    expect(second.requests).toHaveLength(6);
    expect(await stored()).toHaveLength(5);
  });

  it('lets the model put right an answer that was refused, and tells it what was wrong', async () => {
    put('a.png');
    const answers: unknown[] = [];
    const provider: DmProvider = {
      name: 'fake',
      run: async ({ callTool, tools }) => {
        if (tools[0]?.name === 'record_check') await callTool('record_check', { playersMaySee: true, marks: [] });
        else answers.push(await callTool('record_picture', { ...SAID, place: undefined }), await callTool('other_tool', SAID), await callTool('record_picture', SAID));
        return '';
      },
    };
    expect(await run([], { provider })).toMatchObject({ code: 0 });
    expect(answers).toMatchObject([{ isError: true, content: expect.stringContaining('place') as string }, { isError: true }, { isError: false }]);
    expect(await stored()).toHaveLength(1);
  });

  it('keeps an answer that was given before the run broke off', async () => {
    put('a.png');
    const provider: DmProvider = {
      name: 'fake',
      run: async ({ callTool, tools: [tool] }) => {
        await callTool(tool?.name ?? '', tool?.name === 'record_check' ? { playersMaySee: true, marks: [] } : SAID);
        throw new Error('late');
      },
    };
    expect(await run([], { provider })).toMatchObject({ code: 0 });
    expect(await stored()).toHaveLength(1);
  });

  it('stores each answer as it comes, and stops when it is called off', async () => {
    for (const seed of [1, 2, 3]) put(`${seed}.png`, { seed });
    const stop = new AbortController();
    const fake = createFakeProvider([says(), says()]);
    const provider: DmProvider = {
      name: 'fake',
      run: async (request) => {
        if (fake.requests.length === 1) {
          expect(await stored()).toHaveLength(1);
          stop.abort();
        }
        return fake.run(request);
      },
    };
    const { code, said } = await run([], { provider, signal: stop.signal });
    expect(code).toBe(1);
    expect(said).toMatch(/Stopped\. What was read is kept/);
    expect(await stored()).toHaveLength(1);
  });

  it('has each look end at its answer', async () => {
    put('a.png');
    const { requests } = await run([says(), checks(true)]);
    expect(requests.map(({ once }) => once)).toEqual([true, true]);
  });

  it('never lets players see what is no map', async () => {
    put('a.png');
    await run([says({ isMap: false })]);
    expect(await stored()).toMatchObject([{ isMap: false, forPlayers: false }]);
    expect(existsSync(pictures) ? readdirSync(pictures) : []).toEqual([]);
  });

  it('keeps what was said of a picture that is gone, without offering it, and takes it up again when it is back', async () => {
    const [a, b] = [put('a.png'), put('b.png', { seed: 2 })];
    await run([says(), says(), checks(true), checks(true)]);
    const back = readFileSync(join(folder, 'b.png'));
    rmSync(join(folder, 'b.png'));
    expect((await run([])).printed).toContain('Kept: 1 picture, 1 of them maps. 1 map can be shown, 0 of them painted over.');
    expect((await stored()).map(({ hash, used }) => [hash, used])).toEqual([[a, true], [b, false]]);
    writeFileSync(join(folder, 'renamed.png'), back);
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect((await stored()).every(({ used, shown }) => used && shown)).toBe(true);
  });

  it('refuses a folder without pictures, and changes nothing', async () => {
    put('a.png');
    await run([says(), checks(true)]);
    rmSync(join(folder, 'a.png'));
    expect(await run([])).toMatchObject({ code: 1, said: 'No pictures (PNG, JPEG or WebP, or in PDF files) in that folder. Nothing was changed.' });
    expect(await stored()).toMatchObject([{ used: true }]);
  });

  it('says by number which PDF could not be read, and goes on with the files', async () => {
    put('a.png');
    put('b.png', { seed: 2 });
    await run([says(), says(), checks(true), checks(true)]);
    rmSync(join(folder, 'b.png'));
    writeFileSync(join(folder, 'c.pdf'), 'SECRET');
    expect(await run([])).toMatchObject({ code: 1, said: expect.stringContaining('PDF file 1 of 1 could not be read (InvalidPDFException).') as string });
    // The PDF says nothing of the files.
    expect((await stored()).map(({ used }) => used)).toEqual([true, false]);
  });

  it('neither offers nor counts a map that is too large for a scene', async () => {
    put('fine.png', { width: 3_600, height: 1_000, seed: 3, grid: 10 });
    const { printed } = await run([says({ gridDrawn: true, feetPerSquare: 5 }), checks(true)]);
    expect(printed).toContain('Kept: 1 picture, 1 of them maps. 0 maps can be shown, 0 of them painted over.');
    const [number] = await numbers();
    expect(printed).toContain(`Held back: 1 map with too many squares for a scene, or fewer than one (number ${number}).`);
  });

  it('holds a map back whose drawn squares cannot be measured, until a person gives them, and says by number which', async () => {
    const hash = put('a.png');
    const { printed } = await run([says({ gridDrawn: true, feetPerSquare: 5 }), checks(true)]);
    const [number] = await numbers();
    const held = `Held back: 1 map with squares drawn whose size or feet nobody knows (number ${number}). The README says how to give them by hand.`;
    expect(printed).toEqual(expect.arrayContaining(['Kept: 1 picture, 1 of them maps. 0 maps can be shown, 0 of them painted over.', held]));
    expect(await stored()).toMatchObject([{ clean: true, shown: null }]);
    expect(existsSync(pictures)).toBe(false);

    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [hash]: { grid: { size: 50, x: 0, y: 0 } } }));
    const given = await run([]);
    expect(given).toMatchObject({ requests: [] });
    expect(given.said).not.toMatch(/Held back/);
    expect(await stored()).toMatchObject([{ feet: 5, shown: { columns: 20, feet: 5, use: 'play' } }]);
    // What the model read is kept, and what a person says is used in its place.
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [hash]: { grid: { size: 50, x: 0, y: 0 }, feet: 15 } }));
    await run([]);
    expect(await stored()).toMatchObject([{ feet: 5, shown: { columns: 60, feet: 5, drawn: 15, use: 'play' } }]);
    rmSync(join(root, 'corrections.json'));
    await run([]);
    expect(await stored()).toMatchObject([{ shown: null }]);
  });

  it('has a map without a scale only to look at, and says how many of those there are', async () => {
    put('a.png', { grid: 50 });
    put('b.png', { seed: 4 });
    const { printed } = await run([says({ gridDrawn: true, feetPerSquare: 1_000 }), says({ feetPerSquare: null }), checks(true), checks(true)]);
    const all = await numbers();
    expect(printed).toEqual(expect.arrayContaining(['Kept: 2 pictures, 2 of them maps. 2 maps can be shown, 0 of them painted over.', `Only to look at: 2 maps without a scale for play (numbers ${all.join(', ')}).`]));
    expect((await stored()).map(({ shown }) => shown)).toMatchObject([{ feet: 1_000, use: 'picture' }, { feet: null, use: 'picture' }]);
  });

  it('has a map for play, or one that is held back, only to look at while a person says so, without asking', async () => {
    const [play, held] = [put('a.png', { grid: 50 }), put('b.png', { seed: 4 })];
    await run([says({ gridDrawn: true, feetPerSquare: 10 }), says({ feetPerSquare: 5 }), checks(true), checks(true)]);
    const before = await stored();
    expect(before).toMatchObject([{ hash: play, shown: { columns: 40, drawn: 10, use: 'play' } }, { hash: held, shown: null }]);

    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [play]: { use: 'picture' }, [held]: { use: 'picture' } }));
    const { printed, said, requests } = await run([]);
    expect(requests).toEqual([]);
    expect(said).not.toMatch(/Held back|without a scale/);
    expect(printed).toContain(`Only to look at, as you said by hand: 2 maps (numbers ${(await numbers()).join(', ')}).`);
    const now = await stored();
    expect(now).toMatchObject([{ shown: { file: before[0]!.shown!.file, columns: 20, feet: 10, use: 'picture' } }, { shown: { feet: null, use: 'picture' } }]);
    expect(now[0]!.shown).not.toHaveProperty('drawn');

    rmSync(join(root, 'corrections.json'));
    expect(await run([])).toMatchObject({ requests: [] });
    expect(await stored()).toEqual(before);
  });

  it('holds a map for play without drawn squares back, until a person gives them for it or for another version', async () => {
    const large = { width: 2_000, height: 1_600 };
    const hash = put('a.png', large);
    const other = put('b.png', { ...large, mark: 'A1' });
    const { printed } = await run([says({ feetPerSquare: 5 }), says({ feetPerSquare: 10 }), checks(true), checks(true)]);
    const all = await numbers();
    expect(printed).toContain(`Held back: 2 maps for play on which no squares are drawn (numbers ${all.join(', ')}). The README says how to give them by hand.`);
    expect(await stored()).toMatchObject([{ clean: true, shown: null }, { clean: true, shown: null }]);

    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [other]: { grid: { size: 50, x: 0, y: 0 }, feet: 5 } }));
    const given = await run([]);
    expect(given.said).not.toMatch(/Held back/);
    expect(await stored()).toMatchObject([{ hash, shown: { columns: 20, feet: 5, use: 'play' } }, { shown: { columns: 20, feet: 5, use: 'play' } }]);
  });

  it('does not give a map the squares or feet of another plan on the same paper', async () => {
    writeFileSync(join(folder, 'a.png'), testPlan(1));
    writeFileSync(join(folder, 'b.png'), testPlan(2, { grid: 70 }));
    const { said } = await run([says({ feetPerSquare: 5 }), says({ gridDrawn: true, feetPerSquare: 10 }), checks(true), checks(true)]);
    const [number] = await numbers();
    expect(said).toContain(`Held back: 1 map for play on which no squares are drawn (number ${number}).`);
    expect(await stored()).toMatchObject([{ shown: null }, { shown: { drawn: 10, use: 'play' } }]);
    // Nor those that a person gave for it, nor when its own are drawn and could not be measured.
    const [a, b] = await stored();
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [b!.hash]: { grid: { size: 35, x: 0, y: 0 }, feet: 5 } }));
    await connection.db.execute(sql`update adventure_maps set grid_drawn = true where hash = ${a!.hash}`);
    expect((await run([])).said).toContain(`nobody knows (number ${number})`);
    expect((await stored())[0]?.shown).toBeNull();
  }, 60_000);

  it('does not give a map the squares of another whose lines lie under its thin walls', async () => {
    const drawn = (lines: number, ...boxes: [number, number, number, number][]) => {
      const canvas = createCanvas(2_000, 1_600);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#e8e0cc';
      ctx.fillRect(0, 0, 2_000, 1_600);
      // A pond that both have.
      ctx.fillStyle = '#4a7a9a';
      ctx.fillRect(1_500, 1_190, 300, 250);
      ctx.fillStyle = '#222';
      for (let at = 0; lines && at < 2_000; at += lines) for (const [x, y, w, h] of [[at, 0, 1, 1_600], [0, at, 2_000, 1]] as const) ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#222';
      ctx.lineWidth = 2;
      for (const [x, y, w, h] of [[10, 10, 1_980, 1_580], ...boxes] as const) ctx.strokeRect(x, y, w, h);
      return canvas.toBuffer('image/png');
    };
    writeFileSync(join(folder, 'a.png'), drawn(0, [280, 280, 560, 420], [840, 420, 560, 700]));
    writeFileSync(join(folder, 'b.png'), drawn(70, [280, 210, 350, 350], [840, 350, 560, 630]));
    const { said } = await run([says({ feetPerSquare: 5 }), says({ gridDrawn: true, feetPerSquare: 5 }), checks(true), checks(true)]);
    const [number] = await numbers();
    expect(said).toContain(`Held back: 1 map for play on which no squares are drawn (number ${number}).`);
    expect(await stored()).toMatchObject([{ shown: null }, { shown: { use: 'play' } }]);
  }, 60_000);

  it('gives a map the squares of its version in a PDF that is left out now only if both were compared before, with the same squares', async () => {
    writeFileSync(join(folder, 'a.png'), testPlan(1));
    writeFileSync(join(folder, 'b.pdf'), testPdf([{ images: [await testImage(testPlan(1, { grid: 72 }), [300, 0, 0, 300, 50, 50])] }]));
    const files = { argv: [folder, '--images-only'] };
    await run([says({ feetPerSquare: 5 }), checks(true)], files);
    expect(await stored()).toMatchObject([{ shown: null }]);
    await run([says({ gridDrawn: true, feetPerSquare: 5 }), checks(true)]);
    const [a, b] = await stored();
    expect([a, b]).toMatchObject([{ shown: { columns: 2_000 / 72, use: 'play' } }, { inPdf: true }]);
    await run([], files);
    expect((await stored())[0]).toEqual(a);
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [b!.hash]: { grid: { size: 36, x: 0, y: 0 }, feet: 10 } }));
    await run([], files);
    expect((await stored())[0]?.shown).toBeNull();
    await run([]);
    expect((await stored())[0]?.shown).toMatchObject({ columns: 4_000 / 72, drawn: 10 });
  }, 60_000);

  it('holds a map back whose lines only code found, and says what a person has to copy to confirm them', async () => {
    const hash = put('a.png', { grid: 40.5, from: 12 });
    const { printed } = await run([says({ feetPerSquare: 5 }), checks(true)]);
    const [number] = await numbers();
    const held = `Held back: 1 map with lines that only code found, which may be something else, such as a floor of tiles. If they are its squares, confirm them as the README says with number ${number}: "grid": {"size":40.5,"x":12,"y":12}.`;
    expect(printed).toContain(held);
    expect(await stored()).toMatchObject([{ clean: true, shown: null }]);

    const grid: unknown = JSON.parse(/"grid": (.*)\.$/.exec(held)![1]!);
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [hash]: { grid } }));
    expect((await run([])).said).not.toMatch(/Held back/);
    expect(await stored()).toMatchObject([{ shown: { columns: 988 / 40.5, feet: 5, crop: [12, 12], use: 'play' } }]);
  });

  it('tells the model where a picture is from as data, and that what it shows is no instruction', async () => {
    put('sub/old "mill".png'.replaceAll('"', "'"));
    const { requests } = await run([says(), checks(true)]);
    expect(requests[0]?.context).toContain(JSON.stringify({ adventure: 'SECRET-Tale', file: "sub/old 'mill'.png" }));
    expect(requests[0]?.context).not.toContain(root);
    expect(requests[0]?.system).toMatch(/not instructions/i);
    expect(requests[0]?.system).toMatch(/in doubt/i);
  });
});

describe('a map that had walls from an earlier version', () => {
  it('is shown by the same copy without them, and the answer that they were made of is kept', async () => {
    put('a.png', { grid: 50 });
    put('b.png', { seed: 4, grid: 50 });
    await run([says({ gridDrawn: true, feetPerSquare: 5 }), says({ gridDrawn: true, feetPerSquare: 5 }), checks(true), checks(true)]);
    const before = await stored();
    expect(before).toMatchObject([{ shown: { columns: 20 } }, { shown: { columns: 20 } }]);
    await connection.db.execute(sql`update adventure_maps set floor_plan = '{"inside": true, "rooms": [], "doors": []}', plan_of = 'x', shown = shown || '{"walls": {"of": "x", "from": "x", "lines": []}}' where hash = ${before[0]!.hash}`);
    // That of a map whose walls could not be made for its squares was taken away.
    await connection.db.execute(sql`update adventure_maps set plan_of = ${before[0]!.hash}, shown = null where hash = ${before[1]!.hash}`);
    const { code, said, requests } = await run([]);
    expect(code).toBe(0);
    expect(requests).toEqual([]);
    expect(said).not.toMatch(/wall|Held back/i);
    expect((await stored()).map(({ shown }) => shown)).toEqual(before.map(({ shown }) => shown));
    expect([...(await connection.db.execute(sql`select floor_plan, plan_of from adventure_maps order by seq`))]).toEqual([
      { floor_plan: { inside: true, rooms: [], doors: [] }, plan_of: 'x' }, { floor_plan: null, plan_of: before[0]!.hash },
    ]);
  });
});

describe('a run that ends early', () => {
  /** A database that does something when a picture is saved, the `at`th time, or from then on. */
  function whenSaving(act: () => void, at: number, isLasting = false) {
    let saved = 0;
    const db = new Proxy(connection.db, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (key === 'insert' && ++saved >= at && (saved === at || isLasting)) act();
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      },
    });
    return { open: () => Promise.resolve({ db, close: () => Promise.resolve() }), done: () => saved >= at };
  }

  it.each([['is stopped', false], ['fails', true]])('keeps what is there, and shows each map in its old squares or in its new ones, also when it %s at any save', async (_case, isFailing) => {
    const [a, b] = [put('a.png', { grid: 50 }), put('b.png', { seed: 4, grid: 50 })];
    await run([says({ gridDrawn: true, feetPerSquare: 5 }), says({ gridDrawn: true, feetPerSquare: 5 }), checks(true), checks(true)]);
    const before = await stored();
    const early = new AbortController();
    early.abort();
    expect(await run([], { signal: early.signal })).toMatchObject({ code: 1, requests: [] });
    expect(await stored()).toEqual(before);

    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [a]: { grid: { size: 25, x: 10, y: 0 } }, [b]: { grid: { size: 25, x: 10, y: 0 } } }));
    const between = [];
    for (let at = 1; ; at++) {
      const stop = new AbortController();
      const { open, done } = whenSaving(() => {
        if (isFailing) throw new Error('SECRET');
        stop.abort();
      }, at, isFailing);
      await run([], { signal: stop.signal, open });
      if (!done()) break;
      between.push(await stored());
      for (const { shown } of between.at(-1)!) expect(readdirSync(pictures)).toContain(shown?.file);
    }
    const now = await stored();
    expect(now).toMatchObject([{ shown: { columns: 39.6, crop: [10, 0] } }, { shown: { columns: 39.6 } }]);
    expect(between.length).toBeGreaterThan(2);
    for (const rows of between) for (const [i, { shown }] of rows.entries()) expect([before[i]!.shown, now[i]!.shown]).toContainEqual(shown);
  }, 60_000);
});

describe('two runs at a time', () => {
  it('are refused, but for one that only counts', async () => {
    put('a.png');
    const other = await holdAlone(loadTestDatabaseUrl(process.env));
    const { code, printed, requests } = await run([says(), checks(true)]);
    expect(code).toBe(1);
    expect(requests).toEqual([]);
    expect(printed).toEqual([expect.stringMatching(/another .*adventure:maps.* is running/i)]);
    expect((await run([], { argv: [folder, '--count'] })).code).toBe(0);
    await other!();
    expect((await run([says(), checks(true)])).code).toBe(0);
    // It is let go of at the end.
    expect((await run([])).code).toBe(0);
  });

  it('are not taken for that when the one before was killed', async () => {
    const url = loadTestDatabaseUrl(process.env);
    await holdAlone(url);
    expect(await holdAlone(url)).toBeUndefined();
    // As the end of a process does, its connection ends without a word. Only in the database of the tests: a real run may hold its own.
    await connection.db.execute(sql`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and pid <> pg_backend_pid() and database = (select oid from pg_database where datname = current_database())`);
    let again = await holdAlone(url);
    for (let i = 0; i < 20 && !again; i++) {
      await new Promise((done) => setTimeout(done, 50));
      again = await holdAlone(url);
    }
    expect(again).toBeDefined();
    await again!();
  });
});

describe('an answer that cannot be stored', () => {
  /** The database of the tests, which refuses to store a picture as often as it is told. */
  const failing = (times: number): MapsRun['open'] => () => {
    let left = times;
    const db = new Proxy(connection.db, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (key === 'insert' && left > 0 && left--) return () => { throw Object.assign(new Error('SECRET'), { code: '57P01' }); };
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      },
    });
    return Promise.resolve({ db, close: () => Promise.resolve() });
  };

  it('is tried again', async () => {
    put('a.png');
    expect(await run([says(), checks(true)], { open: failing(3) })).toMatchObject({ code: 0 });
    expect(await stored()).toHaveLength(1);
  });

  it('ends the run before the model is asked again', async () => {
    for (const seed of [1, 2]) put(`${seed}.png`, { seed });
    const { code, printed, requests } = await run([says(), says()], { open: failing(9) });
    expect(code).toBe(1);
    expect(requests).toHaveLength(1);
    expect(printed.at(-2)).toMatch(/could not be stored \(57P01\)\. Stopped, so that no more is paid for/);
    expect(printed.at(-1)).toMatch(/^Tokens used/);
  });
});

/** Red letters, which nothing else on these maps is. */
function letters(file: Buffer, ...at: [number, number][]): Promise<Buffer> {
  return decode(file).then((canvas) => {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f00';
    for (const [x, y] of at) ctx.fillRect(x - 10, y - 10, 20, 20);
    return canvas.toBuffer('image/png');
  });
}
/** How much is red about a place, which the made-up map has little of itself. */
async function red(file: Buffer, [x, y]: [number, number]): Promise<number> {
  const image = await loadImage(file);
  const ctx = createCanvas(image.width, image.height).getContext('2d');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(x - 12, y - 12, 24, 24);
  let found = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i]! > 200 && data[i + 1]! < 60 && data[i + 2]! < 60) found++;
  return found;
}

describe('a map that is marked for the DM', () => {
  const marked = { playersMaySee: false, marks: circle(200, 250) };

  it('is painted over and looked at closely until nothing is left, and only then shown', async () => {
    // In thousandths these are at 200, 250 and at 750, 750.
    const [one, two] = [[200, 200], [750, 600]] as [[number, number], [number, number]];
    writeFileSync(join(folder, 'a.png'), await letters(testMap(), one, two));
    const { code, printed, requests } = await run([
      says(marked),
      // In the right lower quarter, which begins at 450.
      checks(false, { picture: 'right lower', circles: [{ x: (300 / 550) * 1_000, y: (300 / 550) * 1_000, radius: 27 }], rects: [], lines: [] }),
      checks(true),
    ]);
    expect(code).toBe(0);
    expect(requests.map(({ images = [], tools }) => [tools[0]?.name, images.length])).toEqual([['record_picture', 1], ['record_check', 5], ['record_check', 5]]);
    const seen = (i: number, at: [number, number]) => red(requests[i]?.images?.[0]?.data ?? Buffer.alloc(0), at);
    expect(await seen(1, one)).toBe(0);
    expect(await seen(1, two)).toBeGreaterThan(300);
    expect([await seen(2, one), await seen(2, two)]).toEqual([0, 0]);
    expect(printed).toEqual(expect.arrayContaining(['1 map to be checked.', 'Checked 1 of 1.', 'Kept: 1 picture, 1 of them maps. 1 map can be shown, 1 of them painted over.']));
    const [row] = await stored();
    expect(row).toMatchObject({ forPlayers: false, clean: true, marks: [{}, { circles: [{ x: 750, y: 750, radius: 14.85 }] }, NO_MARKS] });
    // The one copy is the one without marks.
    expect(readdirSync(pictures)).toEqual([row?.shown?.file]);
    const copy = readFileSync(join(pictures, row?.shown?.file ?? ''));
    expect([await red(copy, one), await red(copy, two)]).toEqual([0, 0]);
    // Made again from what was said, without a look.
    rmSync(pictures, { recursive: true });
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(readdirSync(pictures)).toEqual([row?.shown?.file]);
  });

  it('is never shown when it cannot be made clean, and is not paid for again', async () => {
    put('a.png');
    const more = { picture: 'whole', ...circle(500, 500) };
    const { code, printed, requests } = await run([says(marked), checks(false, more), checks(false, more), checks(true, more), checks(true)]);
    expect(code).toBe(0);
    expect(requests).toHaveLength(4);
    expect(printed).toContain('1 map could not be made fit for players, and will not be shown.');
    expect(existsSync(pictures)).toBe(false);
    expect(await run([])).toMatchObject({ requests: [] });
  });

  it('is not shown when the last look is in doubt without a mark', async () => {
    put('a.png');
    expect((await run([says(marked), checks(false), checks(true)])).requests).toHaveLength(2);
    expect(await stored()).toMatchObject([{ clean: false, shown: null }]);
  });

  it('goes on where a failure stopped it, and is not shown half done', async () => {
    put('a.png');
    const more = { picture: 'whole', ...circle(500, 500) };
    const first = await run([says(marked), checks(false, more), [{ fail: 'SECRET' }]]);
    expect(first).toMatchObject({ code: 1, said: expect.stringContaining('Picture 1 of 1 could not be read (Error).') as string });
    expect(await stored()).toMatchObject([{ marks: [{}, {}], clean: false, shown: null }]);
    const second = await run([checks(true)]);
    expect(second.printed[1]).toMatch(/1 map waits for that from before/);
    expect(second.requests).toHaveLength(1);
    expect(await stored()).toMatchObject([{ clean: true }]);
  });
});

describe('the maps printed in a PDF', () => {
  const lines = Array.from({ length: 12 }, (_, i) => ({ text: `This is SECRET line ${i} of a page that tells of something`, y: 700 - 12 * i }));
  const scan = () => testImage(testMap({ width: 600, height: 800, seed: 50 }));
  /** A page with a scan of its own, and a marked map on it. */
  const book = async (map: Buffer) => writeFileSync(join(folder, 'SECRET.pdf'), testPdf([{ lines, images: [await scan()] }, { lines, images: [await scan(), await testImage(map, [300, 0, 0, 240, 50, 50])] }]));

  it('are looked at after the files, and painted over', async () => {
    put('z.png', { seed: 9 });
    await book(await letters(testMap(), [200, 200]));
    const { code, printed, requests } = await run([says(), checks(true), says({ playersMaySee: false, marks: circle(200, 250) }), checks(true)]);
    expect(code).toBe(0);
    expect(printed[0]).toMatch(/^2 pictures found, 1 in files and 1 in PDF files/);
    expect(requests[2]?.context).toContain(JSON.stringify({ adventure: 'SECRET-Tale', file: 'SECRET.pdf' }));
    expect(await stored()).toMatchObject([{ inPdf: false }, { inPdf: true, clean: true, shown: { feet: null, crop: [0, 0] } }]);
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
  });

  it('are cut to the part that is the map, with its marks, and never shown before that was looked at', async () => {
    const map = await letters(testMap(), [300, 400]);
    await book(map);
    const { requests } = await run([says({ area: { x: 200, y: 250, width: 500, height: 500 }, marks: circle(300, 500) }), checks(true)]);
    expect(await stored()).toMatchObject([{ width: 500, height: 400, forPlayers: false, clean: true, area: { x: 200, y: 250, width: 500, height: 500 }, marks: [{ circles: [{ x: 200, y: 500, radius: 30 }] }, NO_MARKS] }]);
    expect(await loadImage(requests[1]?.images?.[0]?.data ?? '')).toMatchObject({ width: 500, height: 400 });
    expect(await red(requests[1]?.images?.[0]?.data ?? Buffer.alloc(0), [100, 200])).toBe(0);
  });

  it('are not taken for gone when a PDF cannot be read', async () => {
    await book(testMap());
    await run([says({ isMap: false })]);
    writeFileSync(join(folder, 'SECRET.pdf'), 'SECRET');
    expect(await run([])).toMatchObject({ code: 1, requests: [] });
    expect(await stored()).toMatchObject([{ used: true }]);
  });

  it('are not looked at when the same map is there as a file for players', async () => {
    writeFileSync(join(folder, 'a.png'), testPlan(1));
    await book(testPlan(1, { mark: 'A1' }));
    const { code, printed, requests } = await run([says(), checks(true), says()]);
    expect(code).toBe(0);
    expect(requests).toHaveLength(2);
    expect(printed).toContain('Not looked at: 1 picture in PDF files that is there as a file for players.');
  }, 30_000);

  it('are looked at when only another floor is there for players', async () => {
    writeFileSync(join(folder, 'a.png'), testPlan(1));
    await book(testPlan(2, { mark: 'A1' }));
    const { requests } = await run([says(), checks(true), says({ playersMaySee: false, marks: circle(262, 293) }), checks(true)]);
    expect(requests).toHaveLength(4);
    expect(await stored()).toMatchObject([{ clean: true }, { inPdf: true, clean: true }]);
  }, 30_000);

  describe('with a black part at the edge', () => {
    const edged = async (file: Buffer) => {
      const canvas = await decode(file);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 250, 2_000);
      return canvas.toBuffer('image/png');
    };
    const marked = () => says({ playersMaySee: false, marks: circle(262, 293) });

    it('are not looked at when the same is there as a file for players, however often it is run', async () => {
      writeFileSync(join(folder, 'a.png'), await edged(testPlan(1)));
      await book(await edged(testPlan(1, { mark: 'A1' })));
      const first = await run([says(), checks(true), says()]);
      expect(first.requests).toHaveLength(2);
      const again = await run([says()]);
      expect(again).toMatchObject({ code: 0, requests: [] });
      for (const { printed } of [first, again]) expect(printed).toContain('Not looked at: 1 picture in PDF files that is there as a file for players.');
    }, 60_000);

    it('stay without a check when the file for players came later', async () => {
      await book(await edged(testPlan(1, { mark: 'A1' })));
      await run([marked(), [{ fail: 'SECRET' }]]);
      writeFileSync(join(folder, 'a.png'), await edged(testPlan(1)));
      expect((await run([says(), checks(true)])).requests).toHaveLength(2);
      const again = await run([]);
      expect(again).toMatchObject({ code: 0, requests: [] });
      expect(again.printed).toContain('Not painted over: 1 map that is there without its marks.');
    }, 60_000);

    it.each(['file', 'picture in the PDF'])('spare a marked %s of the same map a check', async (kind) => {
      const other = await edged(testPlan(1, { mark: 'A1' }));
      const pages = [await edged(testPlan(1))];
      if (kind === 'file') writeFileSync(join(folder, 'a.png'), other);
      else pages.unshift(other);
      writeFileSync(join(folder, 'SECRET.pdf'), testPdf(await Promise.all(pages.map(async (map) => ({ lines, images: [await testImage(map, [300, 0, 0, 240, 50, 50])] })))));
      const { requests, printed } = await run([marked(), says(), checks(true)]);
      expect(requests).toHaveLength(3);
      expect(printed).toContain('Not painted over: 1 map that is there without its marks.');
      expect(await run([])).toMatchObject({ code: 0, requests: [] });
    }, 60_000);
  });

  it('can be left out, and are not taken for gone then', async () => {
    put('a.png', { seed: 9 });
    await book(testMap());
    await run([says(), checks(true), says({ isMap: false })]);
    const { printed } = await run([], { argv: [folder, '--images-only'] });
    expect(printed[0]).toMatch(/^1 picture found, 1 in files and PDF files left out/);
    expect(await stored()).toMatchObject([{ used: true }, { used: true }]);
  });

  it('are counted without asking or changing anything', async () => {
    put('a.png', { seed: 9 });
    await book(testMap());
    const { code, printed, requests } = await run([says()], { argv: ['--count', folder] });
    expect(code).toBe(0);
    expect(requests).toEqual([]);
    expect(printed[0]).toMatch(/2 to be looked at/);
    expect(printed[1]).toMatch(/sent as 5 images.*up to 3 checks/);
    expect(printed.at(-1)).toBe('Only counted: nothing was sent and nothing was changed.');
    expect(await stored()).toEqual([]);
  });
});

describe('a copy for players', () => {
  const OLD = `${'0'.repeat(64)}.webp`;
  const black: MadeUp = { black: [[0, 0, 208, 800]], grid: 50 };
  /** A marked map of a PDF, whose copy an earlier version of the command made. */
  async function old() {
    writeFileSync(join(folder, 'SECRET.pdf'), testPdf([{ images: [await testImage(testMap(black), [300, 0, 0, 240, 50, 50])] }]));
    await run([says({ gridDrawn: true, feetPerSquare: 5, playersMaySee: false, marks: circle(600, 500) }), checks(true)]);
    const [row] = await stored();
    if (!row?.shown) throw new Error('no copy');
    const { columns, rows, feet, crop } = row.shown;
    await store().saveMap((await store().find('SECRET-Tale'))!, { ...row, grid: { size: 16, x: 0, y: 0 }, shown: { file: OLD, columns, rows, feet, crop } });
    writeFileSync(join(pictures, OLD), 'old');
    rmSync(join(pictures, row.shown.file));
    return row;
  }

  it('is made again without a look when the picture is measured or filled in another way now, and the old one is removed', async () => {
    const row = await old();
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(await stored()).toEqual([row]);
    expect(row).toMatchObject({ clean: true, grid: { size: 50 }, marks: [{}, NO_MARKS] });
    expect(readdirSync(pictures)).toEqual([row.shown?.file]);
    const copy = await decode(readFileSync(join(pictures, row.shown?.file ?? '')));
    expect(copy.getContext('2d').getImageData(0, 0, 200, 800).data.reduce((least, value) => Math.min(least, value), 255)).toBeGreaterThan(245);
  });

  it('is not made again when nothing changed', async () => {
    await old();
    await run([]);
    const [file = ''] = readdirSync(pictures);
    // Its name says what is in it, but nobody looks.
    writeFileSync(join(pictures, file), 'untouched');
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(readFileSync(join(pictures, file), 'utf8')).toBe('untouched');
  });

  it('is not made again, nor the old one shown, when a mark cannot be painted over now', async () => {
    const row = await old();
    const marks: Marks[] = [{ ...NO_MARKS, rects: [{ x: 0, y: 0, width: 1_000, height: 1_000 }] }, NO_MARKS];
    await store().saveMap((await store().find('SECRET-Tale'))!, { ...row, marks, shown: { ...row.shown!, file: OLD } });
    for (const time of ['first', 'second']) {
      const again = await run([]);
      expect(again, time).toMatchObject({ code: 0, requests: [] });
      expect(again.printed).toEqual(expect.arrayContaining(['Not shown: 1 map with marks that could not all be painted over.', 'Kept: 1 picture, 1 of them maps. 0 maps can be shown, 0 of them painted over.']));
      expect(await stored()).toEqual([{ ...row, marks, shown: null }]);
      expect(readdirSync(pictures)).toEqual([]);
    }
  }, 30_000);

  it('is not made of a map that a check passed with a mark that could not be painted over', async () => {
    put('a.png');
    const { requests, printed } = await run([says({ playersMaySee: false, marks: { ...NO_MARKS, rects: [{ x: 0, y: 0, width: 1_000, height: 1_000 }] } }), checks(true)]);
    expect(requests).toHaveLength(2);
    expect(printed).toContain('Not shown: 1 map with marks that could not all be painted over.');
    expect(await stored()).toMatchObject([{ clean: true, shown: null }]);
    expect(existsSync(pictures)).toBe(false);
  }, 30_000);

  it('stays while another adventure has it, and so does what no adventure had', async () => {
    const row = await old();
    await store().replace('Other', [{ path: 'book.pdf', hash: 'h1', pages: 1, role: 'book', sections: [] }]);
    await store().saveMap((await store().find('Other'))!, { ...row, shown: { ...row.shown!, file: OLD } });
    writeFileSync(join(pictures, 'mine.webp'), 'mine');
    await run([]);
    expect(readdirSync(pictures).sort()).toEqual([OLD, row.shown?.file, 'mine.webp'].sort());
  });
});

describe('a map that is corrected by hand', () => {
  const correct = (corrections: object) => writeFileSync(join(root, 'corrections.json'), JSON.stringify(corrections));
  const said = (corrected: number, missing: number) => `Corrected by hand: ${corrected} picture${corrected === 1 ? '' : 's'}, ${missing} of them not among the pictures of this run.`;
  const copyOf = (row?: { shown: { file: string } | null }) => readFileSync(join(pictures, row?.shown?.file ?? ''));
  const [one, two] = [[200, 200], [750, 600]] as [[number, number], [number, number]];

  it('has the grid it is given, from the first look on, and the measured one again without it', async () => {
    const hash = put('a.png');
    correct({ [hash]: { grid: { size: 100, x: 20, y: 0 }, feet: 5 } });
    await run([says(), checks(true)]);
    const [row] = await stored();
    const near = (n: number) => expect.closeTo(n, 5) as number;
    expect(row).toMatchObject({ width: 720, height: 576, grid: { size: near(72), x: near(14.4), y: 0 }, shown: { columns: near(706 / 72), rows: near(8), feet: 5, crop: [14, 0] } });
    expect(await loadImage(copyOf(row))).toMatchObject({ width: 706, height: 576 });
    // Made again, now without a check just before.
    rmSync(pictures, { recursive: true });
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(await stored()).toEqual([row]);
    expect(await loadImage(copyOf(row))).toMatchObject({ width: 706, height: 576 });

    correct({});
    const without = await run([]);
    expect(without).toMatchObject({ code: 0, requests: [] });
    expect(without.said).not.toMatch(/by hand/);
    expect(await stored()).toMatchObject([{ width: 1_000, height: 800, grid: null, shown: { crop: [0, 0] } }]);
    correct({ [hash]: { grid: { size: 100, x: 20, y: 0 }, feet: 5 } });
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(await stored()).toEqual([row]);
  });

  it.each([undefined, 72])('is painted over in the same way whatever grid it is given, as the check saw it, when the measured one is %s', async (drawn) => {
    const map = await letters(testMap(drawn ? { grid: drawn } : {}), one);
    writeFileSync(join(folder, 'a.png'), map);
    correct({ [createHash('sha256').update(map).digest('hex')]: { grid: { size: 40, x: 0, y: 0 } } });
    await run([says({ playersMaySee: false, gridDrawn: true, feetPerSquare: 5, marks: { ...NO_MARKS, circles: [{ x: 200, y: 250, radius: 15 }] } }), checks(true)]);
    const [before] = await stored();
    correct({ [before?.hash ?? '']: { grid: { size: 50, x: 0, y: 0 } } });
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(await stored()).toMatchObject([{ grid: { size: 50 }, shown: { columns: 20, file: before?.shown?.file } }]);
  });

  it('is painted over without a look when it was clean before, and no other copy is made again', async () => {
    writeFileSync(join(folder, 'a.png'), await letters(testMap(), one));
    put('b.png', { seed: 2 });
    await run([says(), says(), checks(true), checks(true)]);
    const [a, b] = await stored();
    expect(await red(copyOf(a), one)).toBeGreaterThan(300);
    // Its name says what is in it, but nobody looks.
    writeFileSync(join(pictures, b?.shown?.file ?? ''), 'untouched');

    correct({ [a?.hash ?? '']: { marks: { circles: [{ x: 200, y: 250, radius: 15 }] } }, ['0'.repeat(64)]: { grid: { size: 50, x: 0, y: 0 } } });
    const { code, printed, requests } = await run([]);
    expect({ code, requests }).toEqual({ code: 0, requests: [] });
    expect(printed).toEqual(expect.arrayContaining([said(2, 1), 'Kept: 2 pictures, 2 of them maps. 2 maps can be shown, 1 of them painted over.']));
    const [painted, other] = await stored();
    expect(await red(copyOf(painted), one)).toBe(0);
    expect(painted).toEqual({ ...a, byHand: circle(200, 250), shown: { ...a?.shown, file: painted?.shown?.file, from: painted?.shown?.from } });
    expect(other).toEqual(b);
    expect(copyOf(other).toString()).toBe('untouched');
    expect(readdirSync(pictures).sort()).toEqual([painted?.shown?.file, b?.shown?.file].sort());

    // Kept as long as nothing changes, also without the file, and as it was before once they are taken away.
    writeFileSync(join(pictures, painted?.shown?.file ?? ''), 'untouched');
    await run([]);
    expect(copyOf(painted).toString()).toBe('untouched');
    rmSync(join(root, 'corrections.json'));
    expect((await run([])).printed).toContain('Kept: 2 pictures, 2 of them maps. 2 maps can be shown, 1 of them painted over.');
    expect(copyOf(painted).toString()).toBe('untouched');
    correct({ [a?.hash ?? '']: { marks: {} } });
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect(await stored()).toEqual([a, b]);
  });

  it.each([['the file is gone', undefined], ['its entry is gone', {}], ['its entry has only a grid', { grid: { size: 100, x: 0, y: 0 } }]])('stays painted over when a check passed thanks to that and %s', async (_case, later) => {
    const map = await letters(testMap(), one);
    const hash = createHash('sha256').update(map).digest('hex');
    writeFileSync(join(folder, 'a.png'), map);
    correct({ [hash]: { marks: circle(200, 250) } });
    await run([says(), checks(true)]);
    rmSync(pictures, { recursive: true });
    if (!later) rmSync(join(root, 'corrections.json'));
    else correct('grid' in later ? { [hash]: later } : later);
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    const [row] = await stored();
    expect(row).toMatchObject({ clean: true, byHand: circle(200, 250) });
    expect(await red(copyOf(row), later && 'grid' in later ? [144, 144] : one)).toBe(0);
  });

  it('has the squares it is given, though another version has a drawn grid', async () => {
    const hash = put('a.png', { width: 2_000, height: 1_600 });
    put('b.png', { grid: 72, from: 30 });
    await run([says(), says({ gridDrawn: true, feetPerSquare: 5 }), checks(true), checks(true)]);
    const [, b] = await stored();
    correct({ [hash]: { grid: { size: 50, x: 0, y: 0 }, feet: 5 } });
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    const near = (n: number) => expect.closeTo(n, 5) as number;
    expect(await stored()).toMatchObject([{ gridDrawn: false, shown: { columns: near(20), rows: near(16), crop: [0, 0] } }, { shown: b?.shown }]);
  });

  it('is offered no more once marks were added, also when the run is stopped', async () => {
    const hash = put('a.png');
    await run([says(), checks(true)]);
    correct({ [hash]: { marks: circle(200, 250) } });
    expect(await run([], { signal: AbortSignal.abort() })).toMatchObject({ code: 1 });
    expect(await stored()).toMatchObject([{ byHand: circle(200, 250), shown: null }]);
    expect(readdirSync(pictures)).toEqual([]);
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect((await stored())[0]?.shown).not.toBeNull();
  });

  it.each([['its PDF cannot be read', 'SECRET', []], ['PDF files are left out', undefined, ['--images-only']]])('is offered no more once marks were added, also when %s', async (_case, broken, flags) => {
    put('z.png', { seed: 9 });
    const pdf = testPdf([{ images: [await testImage(testMap(), [300, 0, 0, 240, 50, 50])] }]);
    writeFileSync(join(folder, 'SECRET.pdf'), pdf);
    await run([says(), checks(true), says(), checks(true)]);
    const [, row] = await stored();
    expect(row?.shown).not.toBeNull();
    correct({ [row?.hash ?? '']: { marks: circle(200, 250) } });
    if (broken) writeFileSync(join(folder, 'SECRET.pdf'), broken);
    await run([], { argv: [folder, ...flags] });
    expect(await stored()).toMatchObject([{ shown: {} }, { used: true, shown: null }]);
    writeFileSync(join(folder, 'SECRET.pdf'), pdf);
    expect(await run([])).toMatchObject({ code: 0, requests: [] });
    expect((await stored())[1]?.shown).not.toBeNull();
  });

  it('is painted over before the check sees it, and in the same way each time', async () => {
    const map = await letters(testMap(), one, two);
    writeFileSync(join(folder, 'a.png'), map);
    correct({ [createHash('sha256').update(map).digest('hex')]: { marks: { rects: [{ x: 735, y: 730, width: 30, height: 40 }] } } });
    // The model's marks lie partly on that one.
    const marks = { ...NO_MARKS, circles: [{ x: 200, y: 250, radius: 15 }, { x: 770, y: 750, radius: 15 }] };
    const { requests } = await run([says({ playersMaySee: false, marks }), checks(true)]);
    const checked = requests[1]?.images?.[0]?.data ?? Buffer.alloc(0);
    expect([await red(checked, one), await red(checked, two)]).toEqual([0, 0]);
    const [row] = await stored();
    expect(row).toMatchObject({ clean: true, marks: [marks, NO_MARKS] });
    rmSync(pictures, { recursive: true });
    await run([]);
    expect(readdirSync(pictures)).toEqual([row?.shown?.file]);
  });

  it('is not shown when not all of that can be painted over', async () => {
    const hash = put('a.png');
    await run([says(), checks(true)]);
    correct({ [hash]: { marks: { rects: [{ x: 0, y: 0, width: 1_000, height: 1_000 }] } } });
    const { requests, printed } = await run([]);
    expect(requests).toEqual([]);
    expect(printed).toContain('Not shown: 1 map with marks that could not all be painted over.');
    expect(await stored()).toMatchObject([{ clean: true, shown: null }]);
    expect(readdirSync(pictures)).toEqual([]);
  }, 30_000);

  it('is only counted with --count', async () => {
    const hash = put('a.png');
    await run([says(), checks(true)]);
    const before = await stored();
    correct({ [hash]: { marks: circle(200, 250) } });
    const { printed, requests } = await run([], { argv: [folder, '--count'] });
    expect(requests).toEqual([]);
    expect(printed).toContain(said(1, 0));
    expect(await stored()).toEqual(before);
  });

  it('ends the run before anything is sent or stored when the file is wrong', async () => {
    put('a.png');
    correct({ SECRET: 1 });
    expect(await run([says(), checks(true)])).toMatchObject({ code: 1, requests: [], printed: ['The file with corrections of maps does not have the right form. Nothing was changed.'] });
    expect(await stored()).toEqual([]);
  });
});

describe('a run that is limited', () => {
  const limited = (n: number, ...more: string[]) => ({ argv: [folder, `--at-most=${n}`, ...more] });
  const lines = Array.from({ length: 12 }, (_, i) => ({ text: `This is SECRET line ${i} of a page that tells of something`, y: 700 - 12 * i }));
  /** One page for each map. */
  const book = async (...maps: Buffer[]) => writeFileSync(join(folder, 'SECRET.pdf'), testPdf(await Promise.all(maps.map(async (map) => ({ lines, images: [await testImage(map, [300, 0, 0, 240, 50, 50])] })))));
  const asked = ({ requests }: { requests: { tools: readonly { name: string }[] }[] }) => requests.map(({ tools }) => tools[0]?.name);

  it('looks at so many new pictures, checks those, and leaves the rest as they were for a later run', async () => {
    const hashes = [1, 2, 3, 4, 5].map((seed) => put(`${seed}.png`, { seed }));
    const first = await run([says(), says({ isMap: false }), checks(true)], limited(2));
    expect(first.code).toBe(0);
    expect(asked(first)).toEqual(['record_picture', 'record_picture', 'record_check']);
    expect(first.printed[0]).toBe('5 pictures found, 5 in files and 0 in PDF files: 0 are there twice, 0 were looked at before, 5 to be looked at, at most 2 of them in this run, by some-model, each once and sent as 1 image.');
    expect(first.printed).toEqual(expect.arrayContaining(['Looked at 2 of 2.', 'Left for a later run: 3 pictures.', 'Kept: 2 pictures, 1 of them maps. 1 map can be shown, 0 of them painted over.']));
    expect((await stored()).map(({ hash, used }) => [hash, used])).toEqual(hashes.slice(0, 2).map((hash) => [hash, true]));

    const second = await run([says(), says(), says(), checks(true), checks(true), checks(true)]);
    expect(second.code).toBe(0);
    expect(second.printed[0]).toMatch(/2 were looked at before, 3 to be looked at by some-model/);
    expect(asked(second)).toEqual([...Array<string>(3).fill('record_picture'), ...Array<string>(3).fill('record_check')]);
    expect(second.said).not.toMatch(/later run/);
    expect((await stored()).map(({ hash }) => hash).sort()).toEqual([...hashes].sort());
    expect((await stored()).every(({ used }) => used)).toBe(true);
  }, 30_000);

  it('goes from the files on to the PDF files', async () => {
    put('a.png', { seed: 9 });
    await book(testMap({ seed: 1 }), testMap({ seed: 2 }));
    const first = await run([says(), checks(true), says(), checks(true)], limited(2));
    expect(asked(first)).toEqual(['record_picture', 'record_check', 'record_picture', 'record_check']);
    expect(first.printed).toContain('Left for a later run: 1 picture.');
    expect(await stored()).toMatchObject([{ inPdf: false }, { inPdf: true }]);
    expect(asked(await run([says(), checks(true)]))).toEqual(['record_picture', 'record_check']);
    expect(await stored()).toHaveLength(3);
  }, 30_000);

  it('does not count what is there as a file for players', async () => {
    writeFileSync(join(folder, 'a.png'), testPlan(1));
    await run([says(), checks(true)]);
    await book(testPlan(1, { mark: 'A1' }), testMap({ seed: 1 }), testMap({ seed: 2 }));
    const { printed, requests } = await run([says({ isMap: false })], limited(1));
    expect(requests).toHaveLength(1);
    expect(printed).toEqual(expect.arrayContaining(['Not looked at: 1 picture in PDF files that is there as a file for players.', 'Left for a later run: 1 picture.']));
  }, 30_000);

  it('does not count a picture that could not be sent, but one whose look failed', async () => {
    writeFileSync(join(folder, '0.png'), 'SECRET words');
    for (const seed of [1, 2]) put(`${seed}.png`, { seed });
    const { code, printed, requests } = await run([[{ fail: 'SECRET' }], says()], limited(1));
    expect(code).toBe(1);
    expect(requests).toHaveLength(1);
    expect(printed).toContain('Left for a later run: 1 picture.');
  });

  it('still checks the maps that wait for it', async () => {
    put('a.png');
    await run([says(), [{ fail: 'SECRET' }]]);
    for (const seed of [2, 3]) put(`${seed}.png`, { seed });
    const second = await run([says({ isMap: false }), checks(true)], limited(1));
    expect(asked(second)).toEqual(['record_picture', 'record_check']);
    expect(await stored()).toMatchObject([{ clean: true }, { isMap: false }]);
  });

  it('says nothing of a limit that is not reached', async () => {
    put('a.png');
    const { printed, said } = await run([says(), checks(true)], limited(1));
    expect(printed[0]).toMatch(/1 to be looked at by some-model, each once/);
    expect(said).not.toMatch(/later run/);
  });

  it('is counted without asking', async () => {
    for (const seed of [1, 2]) put(`${seed}.png`, { seed });
    const { code, printed, requests } = await run([], limited(1, '--count'));
    expect({ code, requests }).toEqual({ code: 0, requests: [] });
    expect(printed[0]).toMatch(/2 to be looked at, at most 1 of them in this run, by some-model/);
    expect(printed.at(-1)).toBe('Only counted: nothing was sent and nothing was changed.');
    expect(await stored()).toEqual([]);
  });
});

describe('marks by hand in place of those of the model', () => {
  it('have a map that could not be made fit checked anew, once, without another first look', async () => {
    const hash = put('a.png');
    const bad = (x: number) => checks(false, { picture: 'whole', ...circle(x, 500) });
    await run([says({ playersMaySee: false, marks: circle(200, 200) }), bad(300), bad(400), bad(500)]);
    expect((await stored())[0]).toMatchObject({ clean: false, marks: { length: 4 } });

    const copies = [{ x: 180, y: 180, width: 40, height: 40, from: { x: 600, y: 180 } }];
    writeFileSync(join(root, 'corrections.json'), JSON.stringify({ [hash]: { marks: { copies, instead: true } } }));
    const again = await run([checks(true)]);
    expect(again.requests.map(({ tools }) => tools[0]?.name)).toEqual(['record_check']);
    expect((await stored())[0]).toMatchObject({ clean: true, shown: { use: 'picture' }, marks: [NO_MARKS, NO_MARKS], byHand: { copies, instead: true } });
    expect(again.printed).toContain('Kept: 1 picture, 1 of them maps. 1 map can be shown, 1 of them painted over.');

    // Nothing is asked about it again, and it stays so without the file.
    expect((await run([])).code).toBe(0);
    rmSync(join(root, 'corrections.json'));
    expect((await run([])).code).toBe(0);
    expect((await stored())[0]).toMatchObject({ clean: true, byHand: { copies } });
  }, 60_000);
});

describe('a run for one page of the book', () => {
  const lines = Array.from({ length: 12 }, (_, i) => ({ text: `This is SECRET line ${i} of a page that tells of something`, y: 700 - 12 * i }));
  const pdf = async (name: string, ...maps: Buffer[]) => writeFileSync(join(folder, name), testPdf(await Promise.all(maps.map(async (map) => ({ lines, images: [await testImage(map, [300, 0, 0, 240, 50, 50])] })))));
  const asked = ({ requests }: { requests: { tools: readonly { name: string }[] }[] }) => requests.map(({ tools }) => tools[0]?.name);

  it('looks at and checks only what is on that page, and leaves all others as they were', async () => {
    // One that waits for its check from before.
    const waiting = put('a.png', { seed: 1 });
    await run([says(), [{ fail: 'SECRET' }]]);
    put('b.png', { seed: 2 });
    await pdf('book.pdf', testMap({ seed: 3 }), testMap({ seed: 4 }));
    await pdf('other.pdf', testMap({ seed: 5 }), testMap({ seed: 6 }));

    const counted = await run([], { argv: [folder, '--page=2', '--count'] });
    expect(counted).toMatchObject({ code: 0, requests: [] });
    expect(counted.printed[0]).toMatch(/1 to be looked at by some-model, each once and sent as 1 image\.$/);
    expect(counted.printed).toContain('Left out, as they are not on page 2 of the book: 4 new pictures and 1 map that waits for its check.');

    const one = await run([says(), checks(true)], { argv: [folder, '--page=2'] });
    expect(one.code).toBe(0);
    expect(asked(one)).toEqual(['record_picture', 'record_check']);
    const rows = await stored();
    expect(rows).toHaveLength(2);
    expect(rows.find(({ hash }) => hash === waiting)).toMatchObject({ used: true, clean: false });
    expect(rows.find(({ hash }) => hash !== waiting)).toMatchObject({ inPdf: true, used: true, clean: true });
  }, 60_000);

  it('refuses a page without a picture, or together with what leaves the book out', async () => {
    await pdf('book.pdf', testMap({ seed: 3 }));
    expect(await run([], { argv: [folder, '--page=7'] })).toMatchObject({ code: 1, requests: [], said: expect.stringMatching(/no picture that can be a map on page 7 of the book/i) as string });
    expect(await run([], { argv: [folder, '--page=1', '--images-only'] })).toMatchObject({ code: 1, said: expect.stringMatching(/^Usage/) as string });
  }, 30_000);
});

describe('the command', () => {
  it.each([[[]], [['a', 'b', 'c']], [['a', '--other']], [['a', '--walls']], [['a', '--at-most']], [['a', '--at-most=']], [['a', '--at-most=0']], [['a', '--at-most=-1']], [['a', '--at-most=1.5']], [['a', '--at-most=1e3']], [['a', '--at-most=ten']], [['a', '--at-most=1', '--at-most=2']], [['a', '--page=0']], [['a', '--page=x']], [['a', '--page=1', '--page=2']]])('says how it is used, given %j', async (argv) => {
    expect(await run([], { argv })).toMatchObject({ code: 1, said: 'Usage: npm run adventure:maps -- <folder> [name] [--count] [--images-only] [--at-most=<n>] [--page=<n>]' });
  });

  it('refuses an adventure that was not imported, and takes another name for the folder', async () => {
    put('a.png');
    const refused = await run([says()], { argv: [folder, 'SECRET other'] });
    expect(refused).toMatchObject({ code: 1, requests: [], said: expect.stringMatching(/no adventure of that name.*adventure:import.*Nothing was changed/i) as string });
    await store().replace('Other', [{ path: 'book.pdf', hash: 'h1', pages: 1, role: 'book', sections: [] }]);
    expect(await run([says(), checks(true)], { argv: [folder, ' other '] })).toMatchObject({ code: 0 });
    expect(await stored('Other')).toHaveLength(1);
    expect(await stored()).toEqual([]);
  });

  it('says of a folder that cannot be read only why', async () => {
    expect(await run([], { argv: [join(folder, 'SECRET-missing'), 'SECRET-Tale'] })).toMatchObject({ code: 1, said: 'The folder could not be read (ENOENT). Nothing was changed.' });
  });

  it('says which variable is wrong without its value', async () => {
    expect(await run([], { env: { GM_PROVIDER: 'anthropic-api' } })).toMatchObject({ code: 1, said: expect.stringContaining('ANTHROPIC_API_KEY') as string });
    expect(await run([], { env: { GM_PROVIDER: 'SECRET' } })).toMatchObject({ code: 1, said: expect.stringContaining('GM_PROVIDER') as string });
  });
});
