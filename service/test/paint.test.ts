import { sql } from 'drizzle-orm';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateDatabase } from '../src/db/migrate';
import { gameStore } from '../src/db/store';
import type { Plan } from '../src/dm/plan';
import { folder, png } from '../src/maps/fixtures';
import { createMaps } from '../src/maps/library';
import { paint } from '../src/paint/commands';
import { PaintRefused } from '../src/paint/download';
import { openEmptyTestDatabase } from './database';

const GAME = { worldId: 'my-world', userId: 'dmUser0000000001' };
const NAMED = 'my-world/dmUser0000000001';
const URL_ = 'https://cdn.openart.ai/SECRET.png';

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let store: ReturnType<typeof gameStore>;
beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());

let art: string;
let lists: string;
let printed: string[];
const fetching = vi.fn<typeof fetch>(() => Promise.resolve(new Response(new Uint8Array(png(1_536, 1_024)))));
beforeEach(async () => {
  await connection.db.execute(sql`truncate turns, campaigns, chapters, encounters, clues, npcs, map_wishes cascade`);
  store = gameStore(connection.db, GAME);
  art = folder();
  lists = folder();
  printed = [];
  fetching.mockClear();
});

const run = (...argv: string[]) => paint({ db: connection.db, artDir: art, listDir: lists, hosts: [], fetch: fetching, log: (line) => printed.push(line) }, argv);
/** What a command says, also when it refuses. Nothing that any says may give a map away. */
async function says(...argv: string[]): Promise<string> {
  const before = printed.length;
  await run(...argv).catch((error: unknown) => {
    expect(error).toBeInstanceOf(PaintRefused);
    printed.push((error as Error).message);
  });
  const said = printed.slice(before).join('\n');
  expect(said).not.toContain('SECRET');
  return said;
}
const approve = () => run('style-save', '--model', 'painter-1', '--words', 'Muted watercolour');
const listed = () => JSON.parse(readFileSync(join(lists, 'maps-to-paint.json'), 'utf8')) as { model: string; maps: Record<string, unknown>[] };

/** A game with a plan that wishes for two maps. */
async function wishing() {
  const agreement = { setting: 'Marsh', play: 'Puzzles', leaveOut: 'nothing', length: 'Short', character: 'Tordek', companions: 'None' };
  await store.addMessage({ messageId: 'm', authorId: 'a', authorName: 'Ann', character: null, fromGm: false, private: false, recap: false, text: 'Yes' });
  const first = await store.openTurn();
  await store.runStep(first?.id ?? '', { key: 'a', name: 'start_campaign', input: {} }, ({ startCampaign }) => startCampaign(agreement));
  await store.saveNarration(first?.id ?? '', 'Agreed.');
  await store.finishTurn(first?.id ?? '');
  const turn = await store.openTurn();
  const encounter = (name: string, shape: 'wide' | 'tall') => ({ name, monsters: [], ground: 'SECRET', want: 'SECRET', giveUp: 'SECRET', map: 'SECRET', paint: { picture: `SECRET ${name}`, shape }, rating: 'easy', adjustedXp: 1 });
  const plan: Plan = {
    goal: { aim: 'SECRET', win: 'SECRET', lose: 'SECRET', told: true },
    outline: { truth: 'SECRET', opponent: 'SECRET', opponentAim: 'SECRET', chapters: [{ title: 'SECRET', purpose: 'SECRET', place: 'SECRET', leadsToGoal: 'SECRET' }] },
    chapter: { places: [{ name: 'SECRET', description: 'SECRET' }], ifNothing: 'SECRET', onward: 'SECRET', rewards: 'SECRET' },
    clues: [],
    people: [],
    encounters: [encounter('ford', 'wide'), encounter('tor', 'tall')],
  };
  await store.finishPlan(turn?.id ?? '', plan);
  const [ford, tor] = (await store.mapWishes()).map(({ name }) => name);
  return { ford: ford ?? '', tor: tor ?? '' };
}

describe('the painting command', () => {
  it('says how many maps each game wants, and nothing of them', async () => {
    expect(await says('status')).toMatch(/nothing to paint/i);
    await wishing();
    const said = await says('status');
    expect(said).toContain(`${NAMED}: 2 to paint (1 wide, 1 tall, 0 square)`);
    expect(said).toMatch(/style.*not approved/i);
  });

  it('keeps the approved style, with the test picture', async () => {
    expect(await says('style', '--words', 'Muted watercolour')).toMatch(/meadow[\s\S]*Muted watercolour|Muted watercolour[\s\S]*meadow/);
    await approve();
    expect(await says('style')).toMatch(/painter-1[\s\S]*Muted watercolour/);
    await run('style-save', '--model', 'painter-2', '--words', 'Ink', '--setting', 'resolution=2K', '--picture', URL_);
    expect(JSON.parse(readFileSync(join(art, 'map-style.json'), 'utf8'))).toEqual({ model: 'painter-2', words: 'Ink', settings: { resolution: '2K' } });
    expect(existsSync(join(art, 'map-style-test.png'))).toBe(true);
  });

  it('lists nothing to paint before a style is approved', async () => {
    await wishing();
    expect(await says('subagent-list', NAMED)).toMatch(/style/i);
    expect(readdirSync(lists)).toEqual([]);
  });

  it('writes what to paint into a file, and prints only where it is', async () => {
    const { ford, tor } = await wishing();
    await approve();
    expect(await says('subagent-list', NAMED)).toMatch(/2 maps.*maps-to-paint\.json/);
    expect(listed()).toEqual({
      game: NAMED,
      model: 'painter-1',
      maps: [
        { name: ford, state: 'new', aspect: '3:2', prompt: expect.stringMatching(/SECRET ford[\s\S]*Muted watercolour/) },
        { name: tor, state: 'new', aspect: '2:3', prompt: expect.stringContaining('SECRET tor') },
      ],
    });
  });

  it('never has a map generated twice', async () => {
    const { ford, tor } = await wishing();
    await approve();
    expect(await says('start', NAMED, ford)).toMatch(/^Go/);
    expect(await says('start', NAMED, ford)).toMatch(/do not generate/i);
    await says('subagent-list', NAMED);
    expect(listed().maps[0]).toEqual({ name: ford, state: 'unconfirmed' });
    expect(await says('submitted', NAMED, ford, 'gen-1')).toMatch(/recorded/i);
    expect(await says('start', NAMED, ford)).toMatch(/do not generate/i);
    await says('subagent-list', NAMED);
    expect(listed().maps[0]).toEqual({ name: ford, state: 'recorded', generationId: 'gen-1' });
    expect(await says('status')).toMatch(/1 begun and not saved, 1 of them with a generation id/);
    expect(await says('submitted', NAMED, tor, 'gen-2')).toMatch(/start/);
    expect(await says('release', NAMED, ford, '--drop-generation')).toMatch(/released/i);
    expect(await says('start', NAMED, ford)).toMatch(/^Go/);
  });

  it('saves a painted map where the library finds it, once', async () => {
    const { ford } = await wishing();
    await approve();
    expect(await says('save', NAMED, ford, URL_)).toMatch(/saved.*1 still to paint/i);
    expect(readdirSync(join(art, 'maps'))).toEqual([`${ford}.png`]);
    expect(await says('save', NAMED, ford, URL_)).toMatch(/already/i);
    expect(fetching).toHaveBeenCalledTimes(1);
    const maps = createMaps({ folder: folder(), paintedFolder: join(art, 'maps') }).forGame({ painted: () => store.mapWishes() });
    expect((await maps.search('', 1)).maps).toMatchObject([{ map: `painted:${ford}`, squares: '30 x 20' }]);
    expect((await store.plan())?.encounters[0]?.mapId).toBe(`painted:${ford}`);
  });

  it('takes the squares from the shape that was painted', async () => {
    const { tor } = await wishing();
    fetching.mockResolvedValueOnce(new Response(new Uint8Array(png(1_024, 1_344))));
    await run('save', NAMED, tor, URL_);
    expect((await store.mapWishes())[1]?.painted).toMatchObject({ columns: 23, rows: 30 });
  });

  it('keeps what was begun when the picture cannot be had', async () => {
    const { ford } = await wishing();
    mkdirSync(join(art, 'maps'), { recursive: true });
    await says('start', NAMED, ford);
    await says('submitted', NAMED, ford, 'gen-1');
    expect(await says('save', NAMED, ford, 'https://example.com/SECRET.png')).toMatch(/example\.com/);
    expect((await store.mapWishes())[0]).toMatchObject({ generationId: 'gen-1', painted: null });
    expect(readdirSync(join(art, 'maps'))).toEqual([]);
  });

  it('gives up a recorded generation only with a flag of its own', async () => {
    const { ford } = await wishing();
    await approve();
    await says('start', NAMED, ford);
    await says('submitted', NAMED, ford, 'gen-1');
    expect(await says('release', NAMED, ford)).toMatch(/paid for[\s\S]*--drop-generation/);
    expect((await store.mapWishes())[0]).toMatchObject({ generationId: 'gen-1' });
    expect(await says('release', NAMED, ford, '--drop-generation')).toMatch(/released/i);
    expect((await store.mapWishes())[0]).toMatchObject({ started: false, generationId: null });
  });

  it('can still paint a map that was begun in a chapter that has ended', async () => {
    const { ford } = await wishing();
    await approve();
    await says('start', NAMED, ford);
    await connection.db.execute(sql`update chapters set ending = 'SECRET over'`);
    await says('subagent-list', NAMED);
    expect(listed().maps).toEqual([{ name: ford, state: 'unconfirmed' }]);
    expect(await says('release', NAMED, ford)).toMatch(/released/i);
    await says('subagent-list', NAMED);
    expect(listed().maps).toEqual([{ name: ford, state: 'new', aspect: '3:2', prompt: expect.stringContaining('SECRET ford') }]);
    expect(await says('start', NAMED, ford)).toMatch(/^Go/);
  });

  /** A map that was painted and saved, and whose file is then gone. */
  async function lost() {
    const { ford, tor } = await wishing();
    await approve();
    await says('start', NAMED, ford);
    await says('submitted', NAMED, ford, 'gen-1');
    await says('save', NAMED, ford, URL_);
    rmSync(join(art, 'maps', `${ford}.png`));
    fetching.mockClear();
    return { ford, tor };
  }

  it('reports a painted map whose picture is gone, by its shape', async () => {
    await lost();
    expect(await says('status')).toContain(`${NAMED}: 1 to paint (0 wide, 1 tall, 0 square), 1 painted whose picture is gone (1 wide, 0 tall, 0 square)`);
    await says('subagent-list', NAMED);
    expect(listed().maps).toContainEqual({ name: expect.any(String), state: 'missing', generationId: 'gen-1', aspect: '3:2', prompt: expect.stringContaining('SECRET ford') });
  });

  it('fetches a lost picture again without it being generated again', async () => {
    const { ford } = await lost();
    expect(await says('start', NAMED, ford)).toMatch(/do not generate[\s\S]*gone/i);
    expect(await says('save', NAMED, ford, URL_)).toMatch(/saved/i);
    expect(existsSync(join(art, 'maps', `${ford}.png`))).toBe(true);
  });

  it('paints a lost picture anew once its generation is given up', async () => {
    const { ford } = await lost();
    expect(await says('release', NAMED, ford)).toMatch(/--drop-generation/);
    expect(await says('release', NAMED, ford, '--drop-generation')).toMatch(/released/i);
    expect(await says('start', NAMED, ford)).toMatch(/^Go/);
  });

  it('removes the list of what to paint when it is done with', async () => {
    await wishing();
    await approve();
    await says('subagent-list', NAMED);
    await says('done');
    expect(readdirSync(lists)).toEqual([]);
    expect(await says('done')).toMatch(/removed/i);
  });

  it.each([
    [], ['paint'], ['subagent-list'], ['subagent-list', 'SECRET'], ['subagent-list', 'other-world/dmUser0000000001'],
    ['start', NAMED], ['start', NAMED, 'SECRET'], ['start', NAMED, '0'.repeat(32)], ['submitted', NAMED, '0'.repeat(32), 'SECRET prompt'],
    ['save', NAMED, '0'.repeat(32), URL_], ['style-save', '--model', 'SECRET words'], ['status', '--SECRET'],
  ])('refuses %j without quoting it', async (...argv) => {
    await wishing();
    await approve();
    await says(...argv);
    expect(fetching).not.toHaveBeenCalled();
    expect((await store.mapWishes()).map(({ started }) => started)).toEqual([false, false]);
  });
});
