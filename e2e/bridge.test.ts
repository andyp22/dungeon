import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { dungeonSchema, layOut, summarise } from '@dungeon/mapgen';
import { type ChatEvent, type CommandData, type Creature, type Fight, MODULE_ID } from '@dungeon/shared';
import { sql } from 'drizzle-orm';
import type { Browser, Page } from 'playwright';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { installModule } from '../module/build/install.ts';
import { type Bridge, type ModuleClient, startBridge } from '../service/src/bridge/server';
import { gameStore } from '../service/src/db/store';
import { migrateDatabase } from '../service/src/db/migrate';
import { TIMING, createDungeonMaster } from '../service/src/dm/dungeon-master';
import { createMaps } from '../service/src/maps/library';
import type { DmProvider } from '../service/src/dm/providers/types';
import { CANNED, type FakeStep, createFakeProvider } from '../service/src/dm/providers/fake';
import { runKeeper } from '../service/src/keeper/keeper';
import { createSignIn } from '../service/src/keeper/sign-in';
import { openEmptyTestDatabase } from '../service/test/database';
import { FOUNDRY_URL, WORLD, assertFoundryClosed, createWorld, dataPath, killFoundry, removeWorld, startFoundry } from './foundry';

const TOKEN = randomBytes(32).toString('hex');
const PASSWORD = randomBytes(12).toString('hex');
const DM = { user: 'Test DM', password: PASSWORD };
const PLAYER = { user: 'Test Player', password: PASSWORD };
const GAMEMASTER = { user: 'Gamemaster', password: PASSWORD };
const BRIDGE_PORT = 3114;
const HEALTHY_WITHIN_MS = 90_000;

const profileDir = mkdtempSync(join(tmpdir(), 'dungeon-e2e-'));
const chats: ChatEvent[] = [];
const log = vi.fn((line: string) => console.log(line));
const loggedCount = (text: string) => log.mock.calls.filter(([line]) => line.includes(text)).length;

let browser: Browser;
let player: Page;
let bridge: Bridge | null = null;
let database: Awaited<ReturnType<typeof openEmptyTestDatabase>> | null = null;
let dm: ReturnType<typeof createDungeonMaster> | null = null;
let connected: ModuleClient | null = null;
let stopKeeper = async () => {};

/** Has the fake DM answer chat from now on, as GM_PROVIDER=fake does, or by a script. */
function startDm(script?: FakeStep[][] | DmProvider, timing = TIMING) {
  if (!database || !connected) throw new Error('not ready');
  const { db } = database;
  dm = createDungeonMaster({
    storeFor: (game) => gameStore(db, game),
    provider: script && 'run' in script ? script : createFakeProvider(script),
    model: 'none',
    execute: (command, game) => (bridge ? bridge.execute(command, game) : Promise.reject(new Error('no bridge'))),
    log,
    timing,
  });
  dm.receiveFight(lastFight, connected);
}
async function stopDm() {
  await dm?.stop();
  dm = null;
}

/** The reply is in the chat a moment before its turn is recorded as finished, and only finished turns are in the history. */
const recorded = () =>
  vi.waitFor(async () => {
    const [open] = (await database?.db.execute(sql`select count(*)::int as n from turns where finished_at is null`)) ?? [];
    expect(open?.n).toBe(0);
  }, { timeout: 30_000, interval: 100 });

const signIn = (who: { user: string; password: string } = DM) =>
  createSignIn({
    foundry: { url: FOUNDRY_URL, ...who },
    bridge: { url: `ws://127.0.0.1:${BRIDGE_PORT}`, token: TOKEN },
    profileDir,
  })(new AbortController().signal);

let lastFight: Fight | null = null;
let actionsHeard = 0;
let quietSeconds = 0;
async function openBridge() {
  bridge = await startBridge({
    host: '127.0.0.1',
    port: BRIDGE_PORT,
    token: TOKEN,
    onChat: async (event, game) => {
      if (dm) await dm.receive(event, game);
      chats.push(event);
    },
    onRoll: (event, game) => (dm ? dm.receiveRoll(event, game) : Promise.reject(new Error('no DM'))),
    onAction: async (event, game) => {
      if (!dm) throw new Error('no DM');
      await dm.receiveAction(event, game);
      actionsHeard++;
    },
    onFight: (fight, game) => {
      lastFight = fight;
      dm?.receiveFight(fight, game);
    },
    onSettings: (settings, game) => {
      quietSeconds = settings.quietSeconds;
      dm?.receiveSettings(settings, game);
    },
    onConnect: (game) => {
      connected = game;
      dm?.wake(game);
    },
    log,
  });
}
/** When a bridge was last healthy. In the service one bridge lives as long as the keeper; here it is replaced. */
let healthyAt = 0;
const lastHealthyAt = () => Math.max(healthyAt, bridge?.lastHealthyAt() ?? 0);
async function closeBridge() {
  healthyAt = lastHealthyAt();
  await bridge?.close();
  bridge = null;
}
function startKeeper() {
  const stop = new AbortController();
  const running = runKeeper({ signIn: () => signIn(), lastHealthyAt, blocked: () => bridge?.blocked() ?? null, log, signal: stop.signal });
  stopKeeper = async () => {
    stop.abort();
    await running;
  };
}
const healthy = (since = Date.now()) =>
  vi.waitFor(() => expect(bridge?.lastHealthyAt()).toBeGreaterThan(since), { timeout: HEALTHY_WITHIN_MS, interval: 200 });
const post = (id: string, text: string) => {
  if (!bridge || !connected) throw new Error('no bridge');
  return bridge.execute({ id, name: 'post_chat', args: { text } }, connected);
};

/** Signs a person in, in a browser of their own. */
async function visit({ user, password }: { user: string; password: string }, storage: Record<string, string> = {}) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
  }, storage);
  const page = await context.newPage();
  await page.goto(`${FOUNDRY_URL}/join`);
  await page.locator('select[name="userid"]').selectOption({ label: user });
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[name="join"]').click();
  await gameReady(page);
  if ((await page.evaluate(() => game.world.id)) !== WORLD) throw new Error('not the test world');
  return page;
}
const gameReady = (page: Page) =>
  page.waitForFunction(() => (globalThis as { game?: { ready?: boolean } }).game?.ready === true, null, { timeout: 180_000 });

/** Types into Foundry's own chat box, as a player does. */
async function type(text: string) {
  await player.evaluate(() => (globalThis as unknown as { ui: { sidebar: { changeTab: (a: string, b: string) => void } } }).ui.sidebar.changeTab('chat', 'primary'));
  const box = player.locator('#chat-message');
  await box.fill(text);
  await box.press('Enter');
}
const typedAs = (text: string) => chats.filter(({ content }) => content.includes(text));
const arrives = (text: string) =>
  vi.waitFor(() => {
    expect(typedAs(text)).toHaveLength(1);
    return typedAs(text)[0];
  }, { timeout: HEALTHY_WITHIN_MS });
const inChat = (id: string) =>
  player.evaluate((messageId) => [...game.messages].filter((message) => message.id === messageId).map(({ content }) => content), id);
const countInChat = (text: string) =>
  player.evaluate((wanted) => [...game.messages].filter(({ content }) => content.includes(wanted)).length, text);

beforeAll(async () => {
  assertFoundryClosed();
  installModule(fileURLToPath(new URL(`../module/dist/${MODULE_ID}`, import.meta.url)), dataPath);
  createWorld();
  database = await openEmptyTestDatabase();
  await migrateDatabase(database.db);
  process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ channel: 'chromium' });
});
afterAll(async () => {
  await stopDm();
  await stopKeeper();
  await closeBridge();
  await database?.close();
  await browser?.close();
  await killFoundry();
  removeWorld();
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
});

describe('signing in', () => {
  it('says when Foundry is not running', async () => {
    await expect(signIn()).rejects.toThrow(/does not answer/);
  });

  it('starts a test server that only this machine can reach', async () => {
    await startFoundry();
    const addresses = Object.values(networkInterfaces()).flatMap((list) => list ?? []);
    const outside = addresses.filter(({ family, internal }) => family === 'IPv4' && !internal);
    expect(outside.length).toBeGreaterThan(0);
    for (const { address } of outside) {
      await expect(fetch(FOUNDRY_URL.replace('127.0.0.1', address), { signal: AbortSignal.timeout(3000) })).rejects.toThrow();
    }
  });

  it('says what is wrong with the user or the world', async () => {
    const admin = await visit({ user: 'Gamemaster', password: '' });
    await admin.evaluate(
      async ({ users, password }) => {
        const { User, game: world } = globalThis as unknown as {
          User: { create: (data: object) => Promise<unknown> };
          game: { user: { update: (data: object) => Promise<unknown> }; settings: { set: (...args: unknown[]) => Promise<unknown> } };
        };
        // First, as a new world leaves this user open.
        await world.user.update({ password });
        for (const user of users) await User.create(user);
        await world.settings.set('dnd5e', 'rulesVersion', 'legacy');
      },
      { password: PASSWORD, users: [{ name: DM.user, password: PASSWORD, role: 4 }, { name: PLAYER.user, password: PASSWORD, role: 1 }] },
    );
    await admin.context().close();

    await expect(signIn({ user: 'Nobody', password: PASSWORD })).rejects.toThrow(/no user named "Nobody"/);
    await expect(signIn({ ...DM, password: 'wrong' })).rejects.toThrow(/refused the password/);
    await expect(signIn(PLAYER)).rejects.toThrow(/not a Game Master/);
    await expect(signIn()).rejects.toThrow(/not enabled in world dungeon-test/);
  });

  it('connects once the module is enabled', async () => {
    const admin = await visit(GAMEMASTER);
    await admin.evaluate(
      (id) =>
        (globalThis as unknown as { game: { settings: { set: (...args: unknown[]) => Promise<unknown> } } }).game.settings.set(
          'core',
          'moduleConfiguration',
          { [id]: true },
        ),
      MODULE_ID,
    );
    await admin.context().close();

    await openBridge();
    startKeeper();
    await healthy();
    player = await visit(PLAYER);
    // Foundry starts a world paused, and the DM lifts that, as the player cannot.
    await vi.waitFor(async () => expect(await player.evaluate(() => (game as unknown as { paused: boolean }).paused)).toBe(false), { timeout: 20_000 });
  });

  it('refuses while the user is signed in elsewhere', async () => {
    await expect(
      createSignIn({
        foundry: { url: FOUNDRY_URL, ...DM },
        bridge: { url: `ws://127.0.0.1:${BRIDGE_PORT}`, token: TOKEN },
        profileDir: join(profileDir, 'second'),
      })(new AbortController().signal),
    ).rejects.toThrow(/already signed in elsewhere/);
  });
});

describe('playing', () => {
  it('relays what the player types, and whispers to the DM', async () => {
    await type('I open the door');
    const event = await arrives('I open the door');
    expect(event).toMatchObject({ author: { name: PLAYER.user, isGm: false }, whisperTo: [] });

    await type(`/w [${DM.user}] I pocket the ring`);
    const whisper = await arrives('I pocket the ring');
    expect(whisper?.whisperTo).toHaveLength(1);
  });

  it('posts as the DM, as text and nothing more', async () => {
    const result = await post('hello', 'Roll <b>[[1d20]]</b>\nNow');
    if (!result.ok) throw new Error(result.error.message);
    const { messageId } = result.data as { messageId: string };
    await vi.waitFor(async () => expect(await inChat(messageId)).toHaveLength(1));
    const shown = player.locator(`#chat [data-message-id="${messageId}"] .message-content`);
    await vi.waitFor(async () => expect((await shown.innerText()).replaceAll('\u2060', '')).toBe('Roll <b>[[1d20]]</b>\nNow'));
    expect(await shown.locator('a, b').count()).toBe(0);
  });

  it('answers a repeated command without posting again', async () => {
    const first = await post('once', 'You hear a click');
    expect(first.ok).toBe(true);
    expect(await post('once', 'You hear a click')).toEqual(first);
    expect(await countInChat('You hear a click')).toBe(1);
  });

  it('gives the player neither the token nor the record of commands', async () => {
    const found = await player.evaluate(async () => ({
      storage: JSON.stringify(localStorage),
      databases: await indexedDB.databases(),
      world: JSON.stringify((game as unknown as { data: unknown }).data),
    }));
    expect(found.world).toContain('Test Player');
    expect(found.storage + found.world).not.toContain(TOKEN);
    expect(found.world).not.toContain('"once"');
    expect(found.databases.filter(({ name }) => name?.startsWith(MODULE_ID))).toEqual([]);
  });
});

describe('the fake DM', () => {
  /** Its replies as the player's client has them: the names of those they are whispered to. */
  const replies = () =>
    player.evaluate((canned) => {
      const { users } = game as unknown as { users: Map<string, { name: string }> };
      return [...game.messages].filter(({ content }) => content === canned).map(({ whisper }) => whisper.map((id) => users.get(id)?.name));
    }, CANNED);
  const answers = (expected: unknown[]) => vi.waitFor(async () => expect(await replies()).toEqual(expected), { timeout: 30_000, interval: 200 });

  it('answers what the player types, in public', async () => {
    startDm();
    await type('What do I see?');
    await answers([[]]);
    await player.locator('#chat .message-content', { hasText: CANNED }).first().waitFor();
  });

  it('answers a whisper with a whisper to its author', async () => {
    await type(`/w [${DM.user}] Is it cursed?`);
    await answers([[], [PLAYER.user]]);
  });

  it('answers what was typed while it was away', async () => {
    await stopDm();
    await closeBridge();
    await type('Are you still there?');
    startDm();
    await openBridge();
    await answers([[], [PLAYER.user], []]);
  });

  it('leaves rolls and dnd5e cards alone', async () => {
    const seen = chats.length;
    await type('/roll 1d20');
    await type('/gmroll 1d20');
    await player.evaluate(async () => {
      const { ChatMessage: Chat } = globalThis as unknown as {
        ChatMessage: { create: (data: object) => Promise<unknown>; getWhisperRecipients: (name: string) => { id: string }[] };
      };
      // As dnd5e posts a card: no style, no flag, and in private roll mode whispered to the Game Masters.
      await Chat.create({ content: '<div class="dnd5e2 chat-card">A card</div>' });
      await Chat.create({ content: '<div class="dnd5e2 chat-card">A card</div>', whisper: Chat.getWhisperRecipients('GM').map(({ id }) => id) });
    });
    // Typed last, so that when it has arrived the others would have too.
    await type('And now?');
    await answers([[], [PLAYER.user], [], []]);
    expect(chats.slice(seen).map(({ content }) => content)).toEqual(['And now?']);
    await stopDm();
  });
});

/** Runs in the browser of a Game Master of their own, never the DM's. */
async function asGamemaster<Result>(work: (page: Page) => Promise<Result>) {
  const page = await visit(GAMEMASTER);
  try {
    return await work(page);
  } finally {
    await page.context().close();
  }
}

describe('rolls, state and compendiums', () => {
  const hitPoints = () =>
    player.evaluate(() => {
      const { actors } = game as unknown as { actors: { getName: (name: string) => { system: { attributes: { hp: { value: number } } } } | undefined } };
      return actors.getName('Test Dwarf')?.system.attributes.hp.value;
    });

  it('has the player roll on a card, then takes the damage off the sheet', async () => {
    await asGamemaster((page) =>
      page.evaluate(async (name) => {
        const { Actor, game: world } = globalThis as unknown as {
          Actor: { create: (data: object) => Promise<unknown> };
          game: { users: { getName: (name: string) => { id: string } } };
        };
        await Actor.create({
          name: 'Test Dwarf', type: 'character', ownership: { default: 0, [world.users.getName(name).id]: 3 },
          system: { attributes: { hp: { value: 12, max: 12 } } },
        });
      }, PLAYER.user),
    );
    startDm([
      [
        { tool: 'request_roll', input: { character: 'Test Dwarf', roll: { kind: 'skill', skill: 'prc' }, dc: 23, reason: 'A noise in the dark' } },
        { tool: 'apply_damage', input: { character: 'Test Dwarf', damage: [{ amount: 5, type: 'fire' }] } },
        { tool: 'set_condition', input: { character: 'Test Dwarf', condition: 'exhaustion', level: 2 } },
        { tool: 'set_condition', input: { character: 'Test Dwarf', condition: 'exhaustion', level: 1 } },
        { tool: 'set_condition', input: { character: 'Test Dwarf', condition: 'prone' } },
        { tool: 'heal', input: { character: 'Test Dwarf', amount: 1 } },
        { text: 'A burning beam falls on you.' },
      ],
      [{ text: 'The round one.' }],
    ], { ...TIMING, remindMs: 2_000 });
    await type('I listen at the door');
    const button = player.locator('#chat [data-dungeon-roll]');
    await button.waitFor({ timeout: 30_000 });
    const card = player.locator('#chat .message', { has: player.locator('[data-dungeon-roll]') });
    expect(await card.innerText()).toContain('A noise in the dark');
    expect(await card.innerText()).not.toMatch(/\bDC\b|23/);
    expect(await hitPoints()).toBe(12);

    // Not what the DM waits for: the card stays, and a reminder comes, once.
    await type('Which button do I press?');
    await player.locator('#chat .message-content', { hasText: 'Test Dwarf: a roll is still waiting for you' }).waitFor({ state: 'attached', timeout: 30_000 });
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await countInChat('a roll is still waiting for you')).toBe(1);
    expect(await button.count()).toBe(1);

    // The sidebar starts collapsed, with the chat log off the screen.
    await player.evaluate(() => (globalThis as unknown as { ui: { sidebar: { expand: () => void } } }).ui.sidebar.expand());
    await button.click();
    await player.locator('#chat .message-content', { hasText: 'A burning beam falls on you.' }).waitFor({ timeout: 30_000 });
    expect(await hitPoints()).toBe(8);
    await vi.waitFor(async () => expect(await button.count()).toBe(0));
    if (!database || !connected) throw new Error('not ready');
    await vi.waitFor(async () => expect(await countInChat('The round one.')).toBe(1), { timeout: 30_000 });
    await recorded();
    await stopDm();
    const [turn] = (await gameStore(database.db, connected).history(50)).slice(-2);
    expect(turn?.events).toMatchObject([
      { kind: 'roll', data: { who: 'Test Dwarf', roll: 'Perception check', total: expect.any(Number) as number }, secret: { dc: 23 } },
      { kind: 'damage', data: { who: 'Test Dwarf', amount: 5, hp: 7 } },
      { kind: 'condition', data: { condition: 'exhaustion', level: 2 } },
      { kind: 'condition', data: { condition: 'exhaustion', level: 1 } },
      { kind: 'condition', data: { condition: 'prone', active: true } },
      { kind: 'healing', data: { amount: 1, hp: 8 } },
    ]);
  });

  it('takes a roll on the sheet for the card, and says why one without the advantage does not count', async () => {
    startDm([[
      // It gives disadvantage, which takes the advantage away.
      { tool: 'set_condition', input: { character: 'Test Dwarf', condition: 'exhaustion', level: 0 } },
      { tool: 'request_roll', input: { character: 'Test Dwarf', roll: { kind: 'skill', skill: 'ste' }, dc: 10, advantage: 'advantage' } },
      { text: 'You creep along the wall.' },
    ]], { ...TIMING, remindMs: 1_000 });
    const onSheet = (skill: string, advantage: boolean) =>
      player.evaluate(async ([wanted, better]) => {
        const { actors } = game as unknown as { actors: { getName: (name: string) => { rollSkill: (...args: object[]) => Promise<{ total: number }[]> } } };
        return (await actors.getName('Test Dwarf').rollSkill({ skill: wanted, advantage: better }, { configure: false }, {}))[0]?.total;
      }, [skill, advantage] as const);
    // Before the card, so it is no answer to it.
    await onSheet('ste', true);
    await type('I sneak past the guard');
    const button = player.locator('#chat [data-dungeon-roll]');
    await button.waitFor({ state: 'attached', timeout: 30_000 });
    await onSheet('acr', true);
    await onSheet('ste', false);
    await vi.waitFor(async () => expect(await countInChat('The roll on the sheet does not count: it was made without the advantage')).toBe(1), { timeout: 30_000 });
    expect(await countInChat('You creep along the wall.')).toBe(0);

    const total = await onSheet('ste', true);
    await vi.waitFor(async () => expect(await countInChat('You creep along the wall.')).toBe(1), { timeout: 30_000 });
    await vi.waitFor(async () => expect(await button.count()).toBe(0));
    await recorded();
    await stopDm();
    if (!database || !connected) throw new Error('not ready');
    const turn = (await gameStore(database.db, connected).history(50)).find(({ events }) => events.some(({ data }) => data.roll === 'Stealth check'));
    expect(turn?.events.filter(({ kind }) => kind === 'roll')).toMatchObject([{ data: { who: 'Test Dwarf', total } }]);
  });

  it('hears of the quiet time that the user sets in the settings, at once and on every connection', async () => {
    expect(quietSeconds).toBe(8);
    await asGamemaster(async (page) => {
      await page.evaluate(() => (game as unknown as { settings: { sheet: { render: (options: object) => Promise<unknown> } } }).settings.sheet.render({ force: true }));
      const form = page.locator('#settings-config');
      await form.locator(`[data-action="tab"][data-tab="${MODULE_ID}"]`).click();
      await form.locator(`input[name="${MODULE_ID}.quietSeconds"]`).fill('2');
      await form.locator('button[type="submit"]').click();
      await form.waitFor({ state: 'detached' });
    });
    await vi.waitFor(() => expect(quietSeconds).toBe(2), { timeout: 10_000 });
    quietSeconds = 0;
    await closeBridge();
    await openBridge();
    await vi.waitFor(() => expect(quietSeconds).toBe(2), { timeout: HEALTHY_WITHIN_MS });
  });

  it('hides a compendium from the DM as soon as it is unticked in the settings', async () => {
    let count = 0;
    const search = async () => {
      if (!bridge || !connected) throw new Error('no bridge');
      const result = await bridge.execute({ id: `search-${++count}`, name: 'search_compendium', args: { query: '', compendium: 'dnd5e.items', page: 1 } }, connected);
      if (!result.ok) throw new Error(result.error.message);
      return (result.data as { total: number }).total;
    };
    expect(await search()).toBeGreaterThan(0);
    await asGamemaster(async (page) => {
      const tick = async (checked: boolean) => {
        await page.evaluate(async (key) => {
          const { settings } = game as unknown as { settings: { menus: Map<string, { type: new () => { render: (options: object) => Promise<unknown> } }> } };
          const Menu = settings.menus.get(key)?.type;
          if (!Menu) throw new Error('there is no such menu');
          await new Menu().render({ force: true });
        }, `${MODULE_ID}.compendiums`);
        const form = page.locator(`#${MODULE_ID}-compendiums`);
        await form.locator('input[name="dnd5e.items"]').setChecked(checked);
        await form.locator('button[type="submit"]').click();
        await form.waitFor({ state: 'detached' });
      };
      await tick(false);
      await vi.waitFor(async () => expect(await search()).toBe(0));
      await tick(true);
      await vi.waitFor(async () => expect(await search()).toBeGreaterThan(0));
    });
  });
});

describe('a fight', () => {
  type Tool = (name: string, input: object) => Promise<Record<string, unknown>>;
  type Scene = CommandData<'read_scene'>;
  const calls: { name: string; result: Record<string, unknown> }[] = [];
  const contexts: string[] = [];
  let goblin = '';
  /** Runs once the DM has been told of an attack from the sheet, and before it settles that: no tool tells it of what comes in then. */
  let during: () => Promise<unknown> = () => Promise.resolve();

  /** Whether the DM asks for the damage of an attack on the sheet with a card, which it is told not to. */
  let asksForDamage = false;

  const near = ({ at }: Creature) => [-1, 0, 1].flatMap((col) => [-1, 0, 1].map((row) => ({ col: (at?.col ?? 0) + col, row: (at?.row ?? 0) + row }))).filter(({ col, row }) => col !== at?.col || row !== at?.row);
  const foe = ({ creatures }: Scene) => creatures.find(({ name, conditions }) => name.startsWith('Goblin') && !conditions.includes('dead')) as Creature;
  async function closeIn(tool: Tool, who: string) {
    const scene = (await tool('read_scene', {})) as unknown as Scene;
    const { at } = scene.creatures.find(({ name }) => name === who) as Creature;
    const target = foe(scene);
    if (near(target).some(({ col, row }) => col === at?.col && row === at.row)) return target;
    for (const square of near(target)) if (!(await tool('move_token', { character: who, path: [square] })).error) return target;
    throw new Error('no way to the goblin');
  }
  /** Plays everyone but the player, until it is the turn of the player. */
  async function playOn(tool: Tool) {
    for (;;) {
      const { fight } = (await tool('read_scene', {})) as unknown as Scene;
      const fighter = fight?.order.find(({ combatant }) => combatant === fight.turn);
      if (!fight || !fighter || fighter.kind === 'player') return;
      if (fighter.kind === 'companion') await tool('use_item', { character: 'Test Mira', item: 'Longsword', targets: [(await closeIn(tool, 'Test Mira')).name] });
      else await tool('use_item', { character: fighter.name, item: 'Shortbow', targets: ['Test Dwarf'] });
      await tool('next_turn', { ends: fighter.name, round: fight.round });
    }
  }
  /** Plays by the rules, as far as this fight needs them, and by what it is told. */
  const fighterDm: DmProvider = {
    name: 'fake',
    run: async ({ context, callTool }) => {
      contexts.push(context);
      const now = context.split('## To answer now')[1] ?? '';
      const tool: Tool = async (name, input) => {
        const result = JSON.parse((await callTool(name, input)).content) as Record<string, unknown>;
        calls.push({ name, result });
        return result;
      };
      if (now.includes('We enter the cave')) {
        await tool('activate_scene', { scene: 'Test Cave' });
        await tool('spawn_tokens', { character: 'Test Dwarf', at: { col: 2, row: 2 } });
        await tool('spawn_tokens', { character: 'Test Mira', at: { col: 2, row: 4 } });
        await tool('spawn_tokens', { entry: goblin, count: 2, at: { col: 6, row: 3 } });
        for (const character of ['Goblin 1', 'Goblin 2']) await tool('heal', { character, amount: 200, temporary: true });
        await tool('start_combat', { fighters: ['Test Dwarf', 'Test Mira', 'Goblin 1', 'Goblin 2'] });
        await playOn(tool);
        return 'Goblins! Your turn.';
      }
      if (now.includes('I strike again')) {
        await tool('use_item', { character: 'Test Dwarf', item: 'Longsword', targets: [(await closeIn(tool, 'Test Dwarf')).name] });
        return 'You swing your sword.';
      }
      if (now.includes('I swing twice')) {
        for (let i = 0; i < 2; i++) await tool('use_item', { character: 'Test Dwarf', item: 'Longsword', mode: 'twoHanded', targets: [(await closeIn(tool, 'Test Dwarf')).name] });
        return 'Two mighty blows.';
      }
      if (now.includes('We win')) {
        await tool('end_combat', { outcome: 'The goblins ran away.' });
        await tool('remove_monsters', { keep: ['Goblin 2'] });
        const { scene } = (await tool('read_scene', {})) as unknown as Scene;
        await tool('reveal_secret_door', { door: scene?.secretDoors[0]?.id });
        return 'It is quiet.';
      }
      if (asksForDamage && /"rolled":"(attack|damage)"/.test(now)) {
        const again = !now.includes('"rolled":"attack"');
        const amount = again ? 3 : Number((await tool('request_roll', { character: 'Test Dwarf', roll: { kind: 'dice', formula: '1d8' } })).total);
        await tool('apply_damage', { character: 'Goblin 1', damage: [{ amount, type: 'slashing' }] });
        return again ? 'That was the same hit.' : 'Your card hits home.';
      }
      if (now.includes('"rolled":"damage"')) {
        await tool('use_item', { character: 'Test Dwarf', item: 'Longsword', targets: ['Goblin 1'] });
        await during();
        during = () => Promise.resolve();
        await tool('apply_damage', { character: 'Goblin 1', damage: [{ amount: 6, type: 'slashing' }] });
        await playOn(tool);
        return 'You hit the goblin.';
      }
      if (now.includes('"rolled":"attack"')) return 'You swing once more.';
      await playOn(tool);
      return 'The others fight on. Your turn.';
    },
  };
  const said = (text: string) => vi.waitFor(async () => expect(await countInChat(text)).toBeGreaterThan(0), { timeout: 90_000, interval: 200 });
  const state = async () => {
    if (!bridge || !connected) throw new Error('no bridge');
    const answer = await bridge.execute({ id: `look-${randomBytes(8).toString('hex')}`, name: 'read_scene', args: {} }, connected);
    if (!answer.ok) throw new Error(answer.error.message);
    return answer.data as Scene;
  };
  const turnOf = async (name: string) => {
    await vi.waitFor(async () => {
      const { fight } = await state();
      expect(fight?.order.find(({ combatant }) => combatant === fight.turn)?.name).toBe(name);
    }, { timeout: 60_000, interval: 300 });
  };
  /** What a player does with the token and the sheet, against the first goblin. */
  const useSheet = (what: { move?: boolean; attack?: boolean; damage: boolean }) =>
    player.evaluate(async ({ move, attack: swing = true, damage }) => {
      const { canvas: map, game: world } = globalThis as unknown as {
        canvas: { ready: boolean; tokens: { placeables: { name: string; document: { x: number; y: number; move: (to: object) => Promise<unknown> }; setTarget: (on: boolean, options: object) => void }[] } };
        game: { actors: { getName: (name: string) => { items: { getName: (name: string) => { system: { activities: { getByType: (type: string) => { rollAttack: (...args: object[]) => Promise<unknown>; rollDamage: (...args: object[]) => Promise<unknown> }[] } } } } } } };
      };
      const token = (name: string) => {
        const found = map.tokens.placeables.find((placeable) => placeable.name === name);
        if (!found) throw new Error(`no ${name} on the map`);
        return found;
      };
      const { x, y } = token('Test Dwarf').document;
      if (move) await token('Test Dwarf').document.move({ x, y: y - 100 });
      token('Goblin 1').setTarget(true, { releaseOthers: true });
      const [attack] = world.actors.getName('Test Dwarf').items.getName('Longsword').system.activities.getByType('attack');
      if (swing) await attack?.rollAttack({}, { configure: false }, {});
      if (damage) await attack?.rollDamage({}, { configure: false }, {});
    }, what);
  /** Presses the button of every card that comes until `done`. */
  const rollCardsUntil = async (done: () => Promise<boolean>) => {
    const until = Date.now() + 90_000;
    while (!(await done())) {
      if (Date.now() > until) throw new Error('it did not come to an end');
      const button = player.locator('#chat [data-dungeon-roll]:not([disabled])').last();
      if (await button.count()) await button.click({ timeout: 2_000 }).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  };

  it('is set up: a scene, a sword, and a companion that the user marks in the settings', async () => {
    if (!bridge || !connected) throw new Error('no bridge');
    await asGamemaster(async (page) => {
      await page.evaluate(async () => {
        const { Actor, Scene: Scenes, game: world } = globalThis as unknown as {
          Actor: { create: (data: object) => Promise<unknown> };
          Scene: { create: (data: object) => Promise<unknown> };
          game: {
            actors: { getName: (name: string) => { update: (data: object) => Promise<unknown>; createEmbeddedDocuments: (type: string, data: object[]) => Promise<unknown> } };
            packs: { get: (id: string) => { getDocuments: () => Promise<{ name: string; toObject: () => object }[]> } };
          };
        };
        const sword = (await world.packs.get('dnd5e.items').getDocuments()).find(({ name }) => name === 'Longsword')?.toObject();
        if (!sword) throw new Error('there is no longsword');
        await Actor.create({ name: 'Test Mira', type: 'character', system: { attributes: { hp: { value: 200, max: 200 } } } });
        await world.actors.getName('Test Dwarf').update({ 'system.attributes.hp': { value: 200, max: 200 } });
        for (const name of ['Test Dwarf', 'Test Mira']) await world.actors.getName(name).createEmbeddedDocuments('Item', [sword]);
        await Scenes.create({ name: 'Test Cave', width: 2000, height: 1500, padding: 0.25, grid: { type: 1, size: 100, distance: 5, units: 'ft' }, walls: [{ c: [2300, 1600, 2300, 1700], door: 2 }] });
        // One of the user's own, which no clearing up may touch.
        await Actor.create({ name: 'Goblin 1', type: 'npc' });
      });
      await page.evaluate(async (key) => {
        const { settings } = game as unknown as { settings: { menus: Map<string, { type: new () => { render: (options: object) => Promise<unknown> } }> } };
        const Menu = settings.menus.get(key)?.type;
        if (!Menu) throw new Error('there is no such menu');
        await new Menu().render({ force: true });
      }, `${MODULE_ID}.companions`);
      const form = page.locator(`#${MODULE_ID}-companions`);
      await form.locator('label', { hasText: 'Test Mira' }).locator('input').check();
      await form.locator('button[type="submit"]').click();
      await form.waitFor({ state: 'detached' });
    });
    const { creatures } = await state();
    expect(creatures.map(({ name, kind }) => [name, kind])).toEqual([['Test Dwarf', 'player'], ['Test Mira', 'companion']]);
    // The player can read the sheet of the companion.
    await vi.waitFor(async () => expect(await player.evaluate(() => (game as unknown as { actors: { getName: (name: string) => { visible: boolean } | undefined } }).actors.getName('Test Mira')?.visible)).toBe(true));
    const found = await bridge.execute({ id: 'find-goblin', name: 'search_compendium', args: { query: 'goblin', compendium: 'dnd5e.monsters', page: 1 } }, connected);
    if (!found.ok) throw new Error(found.error.message);
    const hit = (found.data as CommandData<'search_compendium'>).hits.find(({ name }) => name === 'Goblin');
    goblin = hit?.entry ?? '';
    expect(goblin).not.toBe('');
    // What the campaign planner rates encounters by.
    expect(hit?.cr).toBe(0.25);
    const read = await bridge.execute({ id: 'rate-goblin', name: 'read_compendium', args: { entry: goblin, page: 1 } }, connected);
    expect(read).toMatchObject({ ok: true, data: { type: 'npc', cr: 0.25, xp: 50 } });
  });

  it('starts on the map, with the initiative the player rolls, and comes to the turn of the player by itself', async () => {
    startDm(fighterDm, { ...TIMING, settleMs: 2_000 });
    await type('We enter the cave');
    await rollCardsUntil(async () => (await countInChat('Goblins! Your turn.')) > 0);
    await turnOf('Test Dwarf');
    const { creatures, scene } = await state();
    expect(scene?.name).toBe('Test Cave');
    expect(creatures.filter(({ at }) => at).map(({ name }) => name).sort()).toEqual(['Goblin 1', 'Goblin 2', 'Test Dwarf', 'Test Mira']);
    expect(calls.filter(({ result }) => result.uncertain)).toEqual([]);
  });

  it('takes what the player does in Foundry once, and plays the companion and the monsters after that', async () => {
    const before = (await state()).creatures;
    const round = (await state()).fight?.round ?? 0;
    const seen = calls.length;
    await useSheet({ move: true, damage: true });
    // Once more while the DM is still busy with the first.
    during = async () => {
      const heard = actionsHeard;
      await useSheet({ damage: false });
      await vi.waitFor(() => expect(actionsHeard).toBeGreaterThan(heard), { timeout: 20_000 });
    };
    await said('You hit the goblin.');
    const mine = calls.slice(seen);
    expect(contexts.find((context) => context.split('## To answer now')[1]?.includes('"rolled":"damage"'))).toMatch(/"moved"[\s\S]*"rolled":"attack","item":"Longsword"[\s\S]*"name":"Goblin 1"/);
    // The DM's own attempt to make the same attack is stopped, and what follows from it is not.
    expect(mine.find(({ name }) => name === 'use_item')?.result).toMatchObject({ alreadyDone: true });
    const after = (await state()).creatures;
    const temporary = (list: Creature[]) => list.find(({ name }) => name === 'Goblin 1')?.hp.temp ?? 0;
    expect(temporary(before) - temporary(after)).toBe(6);
    await said('You swing once more.');
    expect(contexts.at(-1)?.split('## To answer now')[1]?.match(/"rolled":"attack"/g)).toHaveLength(1);
    await turnOf('Test Dwarf');

    await player.evaluate(() => (game as unknown as { combat: { nextTurn: () => Promise<unknown> } }).combat.nextTurn());
    await said('The others fight on. Your turn.');
    await turnOf('Test Dwarf');
    expect((await state()).fight?.round).toBe(round + 1);
    const actors = calls.slice(seen).filter(({ name, result }) => name === 'use_item' && !result.alreadyDone).map(({ result }) => result.who);
    expect(actors.sort()).toEqual(['Goblin 1', 'Goblin 2', 'Test Mira']);
  });

  it('applies one hit once when its damage is rolled on a card and on the sheet', async () => {
    const temporary = async () => (await state()).creatures.find(({ name }) => name === 'Goblin 1')?.hp.temp ?? 0;
    const before = await temporary();
    const seen = calls.length;
    asksForDamage = true;
    await useSheet({ damage: false });
    const button = player.locator('#chat [data-dungeon-roll]:not([disabled])').last();
    await button.waitFor({ timeout: 60_000 });
    const heard = actionsHeard;
    await useSheet({ attack: false, damage: true });
    await vi.waitFor(() => expect(actionsHeard).toBeGreaterThan(heard), { timeout: 20_000 });
    await button.click();
    await said('Your card hits home.');
    await said('That was the same hit.');
    asksForDamage = false;
    const mine = calls.slice(seen);
    const rolled = Number(mine.find(({ name }) => name === 'request_roll')?.result.total);
    expect(mine.filter(({ name }) => name === 'apply_damage').map(({ result }) => result.alreadyDone)).toEqual([undefined, true]);
    expect(before - (await temporary())).toBe(rolled);

    // On to the next round.
    const { fight } = await state();
    await player.evaluate(() => (game as unknown as { combat: { nextTurn: () => Promise<unknown> } }).combat.nextTurn());
    await vi.waitFor(async () => expect((await state()).fight?.round).toBe((fight?.round ?? 0) + 1), { timeout: 60_000, interval: 300 });
    await vi.waitFor(async () => expect(await countInChat('The others fight on. Your turn.')).toBe(2), { timeout: 60_000, interval: 300 });
    await turnOf('Test Dwarf');
  });

  it('takes the attack and the damage from the sheet for the cards, twice, and hears of neither again', async () => {
    const seen = calls.length;
    const heard = contexts.length;
    const cards = player.locator('#chat [data-dungeon-roll]:not([disabled])');
    /** As the buttons on the card that the sheet posts, which name that card in the rolls. */
    const strike = (part: 'attack' | 'damage', mode: string) =>
      player.evaluate(async ([what, attackMode]) => {
        type Roll = (...args: object[]) => Promise<unknown>;
        const page = globalThis as unknown as {
          CONFIG: { Dice: { randomUniform: () => number } };
          game: { actors: { getName: (name: string) => { items: { getName: (name: string) => { system: { activities: { getByType: (type: string) => { use: (...args: object[]) => Promise<{ message: { id: string } }>; rollAttack: Roll; rollDamage: Roll }[] } } } } } } };
          swung?: string;
        };
        const [sword] = page.game.actors.getName('Test Dwarf').items.getName('Longsword').system.activities.getByType('attack');
        if (!sword) throw new Error('no sword');
        const usual = page.CONFIG.Dice.randomUniform;
        // An 18: it hits, and is not critical.
        page.CONFIG.Dice.randomUniform = () => 0.12;
        try {
          if (what === 'attack') page.swung = (await sword.use({ subsequentActions: false }, { configure: false }, {})).message.id;
          const message = { data: { 'flags.dnd5e.originatingMessage': page.swung } };
          await (what === 'attack' ? sword.rollAttack({ attackMode }, { configure: false }, message) : sword.rollDamage({ attackMode }, { configure: false }, message));
        } finally {
          page.CONFIG.Dice.randomUniform = usual;
        }
      }, [part, mode] as const);
    const cardFor = (what: string, n: number) => vi.waitFor(async () => {
      expect(await countInChat(what)).toBe(n);
      expect(await cards.count()).toBe(1);
    }, { timeout: 60_000 });
    const [attacks, damages] = [await countInChat('Attack with Longsword'), await countInChat('Damage of Longsword')];

    await type('I swing twice');
    for (const n of [1, 2]) {
      await cardFor('Attack with Longsword', attacks + n);
      await strike('attack', 'twoHanded');
      await cardFor('Damage of Longsword', damages + n);
      // The dice for one hand are no answer to a card for both.
      if (n === 1) await strike('damage', 'oneHanded');
      await strike('damage', 'twoHanded');
    }
    await said('Two mighty blows.');
    const used = calls.slice(seen).filter(({ name }) => name === 'use_item');
    expect(used).toHaveLength(2);
    // 1d10 for both hands.
    for (const { result } of used) expect(result).toMatchObject({ targets: [{ hit: true, natural: 18, took: 9 }] });
    expect(used.some(({ result }) => 'alreadyDone' in result || 'alsoSpentOnSheet' in result)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    expect(contexts).toHaveLength(heard + 1);
    expect(await cards.count()).toBe(0);
  });

  it('carries out what the player types, with cards for the dice, and ends', async () => {
    const seen = calls.length;
    await type('I strike again');
    await rollCardsUntil(async () => (await countInChat('You swing your sword.')) > 0);
    const used = calls.slice(seen).find(({ name }) => name === 'use_item')?.result as { who: string; targets: { hit?: boolean; took?: number; rolled?: boolean }[] };
    expect(used).toMatchObject({ who: 'Test Dwarf', targets: [{ hit: expect.any(Boolean) as boolean }] });
    expect(used.targets[0]?.rolled).toBeUndefined();
    if (used.targets[0]?.hit) expect(used.targets[0].took).toBeGreaterThan(0);

    // The same attack once more, on the sheet: what the cards did is not applied again.
    const temporary = async () => (await state()).creatures.find(({ name }) => name === 'Goblin 1')?.hp.temp;
    const before = await temporary();
    const since = calls.length;
    await useSheet({ damage: true });
    await vi.waitFor(async () => expect(await countInChat('You hit the goblin.')).toBe(2), { timeout: 60_000, interval: 200 });
    expect(calls.slice(since).filter(({ name }) => name === 'use_item' || name === 'apply_damage').map(({ result }) => result.alreadyDone)).toEqual([true, true]);
    expect(await temporary()).toBe(before);

    await type('We win');
    await said('It is quiet.');
    expect((await state()).fight).toBeNull();
    await recorded();
    await stopDm();
    const left = await player.evaluate(() => {
      const { actors, scenes } = game as unknown as {
        actors: Iterable<{ name: string }>;
        scenes: { getName: (name: string) => { tokens: Iterable<{ name: string }>; walls: Iterable<{ door: number }> } };
      };
      const cave = scenes.getName('Test Cave');
      return { actors: [...actors].map(({ name }) => name).sort(), tokens: [...cave.tokens].map(({ name }) => name).sort(), doors: [...cave.walls].map(({ door }) => door) };
    });
    // Goblin 1 is that of the user, and the sheet is that of the one who was kept.
    expect(left).toEqual({ actors: ['Goblin', 'Goblin 1', 'Test Dwarf', 'Test Mira'], tokens: ['Goblin 2', 'Test Dwarf', 'Test Mira'], doors: [1] });

    if (!database || !connected) throw new Error('not ready');
    const events = (await gameStore(database.db, connected).history(60)).flatMap((turn) => turn.events);
    const taken = events.filter(({ kind }) => kind === 'use').flatMap(({ data }) => data.targets as { name: string; took?: number }[]).filter(({ name }) => name === 'Test Dwarf').reduce((sum, { took = 0 }) => sum + took, 0);
    expect((await state()).creatures.find(({ name }) => name === 'Test Dwarf')?.hp.value).toBe(200 - taken);
    // What monsters roll stays with the DM.
    const known = await player.evaluate(() => JSON.stringify([...game.messages].filter(({ content }) => content.includes('Shortbow'))));
    expect(known).toBe('[]');
  });

  it('gives the party a companion from a compendium, whose sheet has nothing for the Game Master', async () => {
    if (!bridge || !connected) throw new Error('no bridge');
    const made = await bridge.execute({ id: 'make-companion', name: 'create_companion', args: { entry: goblin, name: 'Test Pip' } }, connected);
    if (!made.ok) throw new Error(made.error.message);
    expect((await state()).creatures).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Test Pip', kind: 'companion' })]));
    const sheet = await player.evaluate(() => {
      const pip = (game as unknown as { actors: { getName: (name: string) => { items: { size: number }; toObject: () => { system: { details: { biography: unknown } } } } | undefined } }).actors.getName('Test Pip');
      return { items: pip?.items.size, biography: pip?.toObject().system.details.biography };
    });
    expect(sheet.items).toBeGreaterThan(0);
    expect(sheet.biography).toEqual({ value: '', public: '' });
  });

  it('rests a companion, and lets nobody shoot through a wall', async () => {
    if (!bridge || !connected) throw new Error('no bridge');
    const run = (name: string, args: object) => bridge?.execute({ id: `e2e-${randomBytes(8).toString('hex')}`, name, args } as never, connected as never);
    const idOf = async (name: string) => (await state()).creatures.find((creature) => creature.name === name)?.id ?? '';

    const pip = await idOf('Test Pip');
    expect(await run('apply_damage', { actorId: pip, parts: [{ amount: 3, type: 'fire' }], magical: false })).toMatchObject({ ok: true });
    expect(await run('rest', { actorId: pip, length: 'long' })).toMatchObject({ ok: true, data: { name: 'Test Pip' } });
    const rested = (await state()).creatures.find(({ name }) => name === 'Test Pip')?.hp;
    expect(rested?.value).toBe(rested?.max);

    const shot = { creatureId: await idOf('Goblin 2'), item: 'Shortbow', targets: [await idOf('Test Dwarf')], advantage: 'normal', roll: true };
    /** Walls close around the player's token, or none of them. */
    const fence = (up: boolean) =>
      asGamemaster((page) =>
        page.evaluate(async (put) => {
          const { game: world } = globalThis as unknown as {
            game: { scenes: { getName: (name: string) => {
              tokens: { getName: (name: string) => { x: number; y: number } };
              walls: Iterable<{ id: string; door: number }>;
              createEmbeddedDocuments: (type: string, data: object[]) => Promise<unknown>;
              deleteEmbeddedDocuments: (type: string, ids: string[]) => Promise<unknown>;
            } } };
          };
          const cave = world.scenes.getName('Test Cave');
          if (!put) return cave.deleteEmbeddedDocuments('Wall', [...cave.walls].filter(({ door }) => door === 0).map(({ id }) => id));
          const { x, y } = cave.tokens.getName('Test Dwarf');
          const [left, top, right, bottom] = [x - 10, y - 10, x + 110, y + 110];
          return cave.createEmbeddedDocuments('Wall', [[left, top, right, top], [right, top, right, bottom], [right, bottom, left, bottom], [left, bottom, left, top]].map((c) => ({ c })));
        }, up),
      );
    await fence(true);
    await vi.waitFor(async () => expect(await run('use_item', shot)).toMatchObject({ ok: false, error: { code: 'rejected', message: expect.stringMatching(/cannot see Test Dwarf/) as string } }), { timeout: 20_000, interval: 500 });
    await fence(false);
    await vi.waitFor(async () => expect((await run('use_item', shot))?.ok).toBe(true), { timeout: 20_000, interval: 500 });
  });
});

describe('a map of the library', () => {
  /** A real picture, one colour all over, as Foundry has to draw it. */
  function picture(width: number, height: number): Buffer {
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
      const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
      length.writeUInt32BE(data.length);
      check.writeUInt32BE(crc32(body));
      return Buffer.concat([length, body, check]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    // 8 bits a channel, red, green and blue.
    header.set([8, 2, 0, 0, 0], 8);
    const rows = Buffer.alloc(height * (1 + width * 3), 0x60);
    for (let row = 0; row < height; row++) rows[row * (1 + width * 3)] = 0;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  }
  const FILE = `${randomBytes(16).toString('hex')}.png`;
  const copy = join(dataPath, 'Data', 'assets', MODULE_ID, 'maps', FILE);
  const folder = mkdtempSync(join(tmpdir(), 'dungeon-e2e-maps-'));
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
    rmSync(copy, { force: true });
  });

  it('becomes a scene with walls, a door and a light when it is put on the table, and only once', async () => {
    if (!bridge || !connected) throw new Error('no bridge');
    writeFileSync(join(folder, 'vault.dd2vtt'), JSON.stringify({
      resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 70 },
      line_of_sight: [[{ x: 1, y: 1 }, { x: 4, y: 1 }]],
      portals: [{ bounds: [{ x: 4, y: 1 }, { x: 5, y: 1 }], closed: true }],
      lights: [{ position: { x: 3, y: 3 }, range: 4, intensity: 8, color: 'ffffaa00' }],
      environment: { ambient_light: 'ff101010' },
      image: picture(700, 560).toString('base64'),
    }));
    const scene = await createMaps({ folder, foundryData: dataPath }).scene('vault.dd2vtt', () => Promise.resolve(FILE));
    const own = await player.evaluate(() => (game as unknown as { scenes: { size: number } }).scenes.size);
    const show = () => bridge?.execute({ id: `map-${randomBytes(8).toString('hex')}`, name: 'activate_scene', args: { map: scene } }, connected as ModuleClient);
    const first = await show();
    expect(first).toMatchObject({ ok: true, data: { name: `Map ${FILE.slice(0, 6)}` } });
    expect(await show()).toMatchObject({ ok: true, data: (first as { data: object }).data });
    await vi.waitFor(async () => {
      const seen = await player.evaluate(() => {
        const { scenes } = game as unknown as {
          scenes: { size: number; active: { width: number; grid: { size: number }; background: { src: string }; walls: Iterable<{ door: number }>; lights: { size: number } } };
        };
        const { width, grid, background, walls, lights } = scenes.active;
        return { scenes: scenes.size, width, grid: grid.size, src: background.src, doors: [...walls].map(({ door }) => door), lights: lights.size };
      });
      expect(seen).toEqual({ scenes: own + 1, width: 700, grid: 70, src: `assets/${MODULE_ID}/maps/${FILE}`, doors: [0, 1], lights: 1 });
    }, { timeout: 30_000, interval: 500 });
  });

  it('that is only to look at is seen whole by a player who stands nowhere on it, without squares, and takes nobody', async () => {
    if (!bridge || !connected) throw new Error('no bridge');
    const [link, client] = [bridge, connected];
    const run = (name: string, args: object) => link.execute({ id: `look-${randomBytes(8).toString('hex')}`, name, args } as Parameters<Bridge['execute']>[0], client);
    const region = `${randomBytes(16).toString('hex')}.png`;
    const at = join(dataPath, 'Data', 'assets', MODULE_ID, 'maps', region);
    writeFileSync(at, picture(800, 600));
    try {
      expect(await run('activate_scene', { map: { file: region, width: 800, height: 600, gridSize: 72, walls: [], lights: [], lit: true, picture: true } })).toMatchObject({ ok: true });
      await vi.waitFor(async () => {
        const seen = await player.evaluate(() => {
          const { ready, scene, visibility } = (globalThis as unknown as { canvas: {
            ready: boolean; scene: { grid: { type: number; units: string; distance: number }; background: { src: string } } | null; visibility: { visible: boolean };
          } }).canvas;
          return ready && scene && { src: scene.background.src, type: scene.grid.type, units: scene.grid.units, isDarkened: visibility.visible };
        });
        expect(seen).toEqual({ src: `assets/${MODULE_ID}/maps/${region}`, type: 0, units: '', isDarkened: false });
        // The picture is grey all over, and what a player cannot see is black. Foundry's windows would lie over it.
        const screen = await loadImage(await player.screenshot({ style: '#interface, .application { visibility: hidden !important; }' }));
        const drawing = createCanvas(screen.width, screen.height).getContext('2d');
        drawing.drawImage(screen, 0, 0);
        const { data } = drawing.getImageData(0, 0, screen.width, screen.height);
        let grey = 0;
        for (let i = 0; i < data.length; i += 4) if ([0, 1, 2].every((channel) => Math.abs((data[i + channel] ?? 0) - 0x60) < 12)) grey++;
        const zoom = await player.evaluate(() => (globalThis as unknown as { canvas: { stage: { scale: { x: number } } } }).canvas.stage.scale.x);
        expect(grey / (800 * 600 * zoom ** 2)).toBeGreaterThan(0.9);
      }, { timeout: 30_000, interval: 500 });
      const read = await run('read_scene', {});
      expect(read).toMatchObject({ ok: true, data: { scene: { map: region, picture: true } } });
      const refused = { ok: false, error: { code: 'rejected', message: expect.stringMatching(/only to look at/) as string } };
      const dwarf = (read as { data: CommandData<'read_scene'> }).data.creatures.find(({ name }) => name === 'Test Dwarf')?.id;
      expect(await run('spawn', { creatureId: dwarf, count: 1, disposition: 'friendly', onMap: true })).toMatchObject(refused);
      // A fight without a map goes on beside it.
      const begun = await run('start_combat', { fighters: [{ creatureId: dwarf, initiative: 10 }], surprised: [] });
      expect(begun).toMatchObject({ ok: true, data: { fight: { round: 1, order: [{ creature: dwarf }] } } });
      expect(await run('end_combat', { fightId: (begun as { data: CommandData<'start_combat'> }).data.fight.id })).toMatchObject({ ok: true, data: { found: true } });
      const { id } = (read as { data: CommandData<'read_scene'> }).data.scene!;
      expect(await run('activate_scene', { sceneId: id })).toMatchObject({ ok: true, data: { id, picture: true } });
    } finally {
      rmSync(at, { force: true });
    }
  });
});

describe('a drawn map', () => {
  const spec = dungeonSchema.parse({
    rooms: [{ key: 'hall', size: 'large', contents: ['pillars'] }, { key: 'vault', size: 'small' }],
    links: [{ from: 'hall', to: 'vault', kind: 'locked' }],
    entrance: 'hall',
  });
  const drawn = { name: randomBytes(16).toString('hex'), spec, seed: 'e2e', layout: layOut(spec, 'e2e') };
  const FILE = `${drawn.name}.webp`;
  const copy = join(dataPath, 'Data', 'assets', MODULE_ID, 'maps', FILE);
  afterAll(() => rmSync(copy, { force: true }));

  const run = async (name: string, args: object) => {
    if (!bridge || !connected) throw new Error('no bridge');
    return bridge.execute({ id: `drawn-${randomBytes(8).toString('hex')}`, name, args } as Parameters<Bridge['execute']>[0], connected);
  };
  const data = async <Name extends 'read_scene' | 'search_compendium' | 'spawn'>(name: Name, args: object) => {
    const answer = await run(name, args);
    if (!answer.ok) throw new Error(answer.error.message);
    return answer.data as CommandData<Name>;
  };

  it('is shown with walls that stop tokens, pillars that nobody is put in, and a locked door that the DM unlocks', async () => {
    const scene = await createMaps({ folder: profileDir, foundryData: dataPath })
      .forGame({ drawn: () => Promise.resolve([drawn]) })
      .scene(`drawn:${drawn.name}`, () => Promise.reject(new Error('a drawn map has a name')));
    expect(await run('activate_scene', { map: scene })).toMatchObject({ ok: true });

    const { hits } = await data('search_compendium', { query: 'goblin', compendium: 'dnd5e.monsters', page: 1 });
    const entry = hits.find(({ name }) => name === 'Goblin')?.entry;
    const bring = async (at?: { col: number; row: number }) => {
      const { creatures: [creature] } = await data('spawn', { entry, count: 1, disposition: 'hostile', onMap: true, ...(at && { at }) });
      if (!creature) throw new Error('nobody came');
      return creature;
    };

    const first = await bring();
    expect(first.at).toEqual(drawn.layout.start);
    const [pillar] = drawn.layout.props.filter(({ kind }) => kind === 'pillar');
    if (!pillar) throw new Error('no pillar');
    const beside = await bring({ col: pillar.col, row: pillar.row });
    expect(beside.at).not.toEqual({ col: pillar.col, row: pillar.row });

    // Into the rock in the corner of the map.
    expect(await run('move_token', { creatureId: first.id, path: [{ col: 0, row: 0 }] })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/wall is in the way/) as string } });

    const [door] = summarise(spec, drawn.layout).doors;
    if (!door) throw new Error('no door');
    const [near, far] = door.at;
    const guard = await bring(near);
    expect(guard.at).toEqual(near);
    const through = () => run('move_token', { creatureId: guard.id, path: [far] });
    expect(await through()).toMatchObject({ ok: false });

    const { scene: read } = await data('read_scene', {});
    expect(read?.map).toBe(FILE);
    const [locked] = read?.lockedDoors ?? [];
    if (!read || !locked) throw new Error('no locked door');
    expect(await run('unlock_door', { sceneId: read.id, doorId: locked.id })).toMatchObject({ ok: true });
    // Unlocked, and still shut.
    expect(await through()).toMatchObject({ ok: false });
    expect((await data('read_scene', {})).scene?.lockedDoors).toEqual([]);
  });
});

describe('an installed adventure', () => {
  type Result = Record<string, unknown>;
  const contexts: string[] = [];
  const results = new Map<string, Result>();
  /** Calls its tools in order, and uses what one gives in the next, which a script cannot. */
  const guide: DmProvider = {
    name: 'fake',
    run: async ({ context, callTool }) => {
      contexts.push(context);
      const tool = async (name: string, input: object) => {
        const result = JSON.parse((await callTool(name, input)).content) as Result;
        results.set(name, result);
        return result;
      };
      if (!(context.split('## To answer now')[1] ?? '').includes('We set out')) return 'The road is quiet.';
      const found = async (query: string, type: string) => {
        const { hits } = (await tool('search_compendium', { query, type })) as unknown as CommandData<'search_compendium'>;
        return hits.find(({ compendium }) => compendium === 'world.test-adventure')?.entry ?? '';
      };
      const adventure = await found('', 'Adventure');
      await tool('read_compendium', { entry: adventure });
      await tool('roll_table', { entry: await found('Road Finds', 'RollTable') });
      await tool('activate_scene', { entry: await found('Vale', 'Scene') });
      const { scene } = (await tool('read_scene', {})) as unknown as CommandData<'read_scene'>;
      results.set('before', scene as unknown as Result);
      await tool('reveal_label', { label: scene?.labels?.find(({ text }) => text === 'Old Mill')?.id });
      await tool('spawn_tokens', { character: 'Test Dwarf', at: { col: 1, row: 1 } });
      await tool('move_token', { character: 'Test Dwarf', path: [{ col: 3, row: 2 }] });
      await tool('save_place', { hex: { col: 3, row: 2 }, holds: 'A broken cart' });
      const rat = await found('Mill Rat', 'npc');
      await tool('rate_encounter', { monsters: [{ entry: rat, count: 2 }] });
      await tool('spawn_tokens', { entry: rat, at: { col: 5, row: 2 } });
      return 'The vale lies before you.';
    },
  };

  it('is found, rolled on, shown, travelled and given its monsters, and a label appears only when discovered', async () => {
    await asGamemaster((page) =>
      page.evaluate(async () => {
        const { foundry, CONFIG, game: world } = globalThis as unknown as {
          foundry: { documents: { collections: { CompendiumCollection: { createCompendium: (data: object) => Promise<{ collection: string }> } } } };
          CONFIG: { Adventure: { documentClass: { create: (data: object, options: object) => Promise<unknown> } } };
          game: { user: { id: string } };
        };
        const id = (kind: string) => kind.padEnd(16, '0');
        const label = (name: string, text: string, x: number, hidden: boolean) =>
          ({ _id: id(name), author: world.user.id, x, y: 300, shape: { type: 'r', width: 200, height: 80 }, text, fontSize: 32, interface: true, hidden });
        const pack = await foundry.documents.collections.CompendiumCollection.createCompendium({ type: 'Adventure', name: 'test-adventure', label: 'Test Adventure' });
        await CONFIG.Adventure.documentClass.create({
          name: 'The Mill Road',
          journal: [{ _id: id('story'), name: 'Story', pages: [{ _id: id('start'), name: 'Start', type: 'text', text: { content: '<p>The mill has stopped.</p>' } }] }],
          // A face of the die without a result, as some published tables have.
          tables: [{ _id: id('finds'), name: 'Road Finds', formula: '1d4', results: [{ _id: id('coins'), type: 'text', range: [1, 3], description: 'You find [[1d6]] coins.' }] }],
          scenes: [{
            _id: id('vale'), name: 'Vale', width: 1600, height: 1200, padding: 0.25, tokenVision: true, environment: { globalLight: { enabled: false } },
            grid: { type: 4, size: 100, distance: 3, units: 'miles' }, drawings: [label('mill', 'Old Mill', 600, false), label('ambush', 'Ambush', 900, true)],
          }],
          actors: [{ _id: id('rat'), name: 'Mill Rat', type: 'npc', system: { details: { cr: 0.25 }, attributes: { hp: { value: 7, max: 7 } } } }],
        }, { pack: pack.collection });
      }),
    );
    startDm(guide);
    await type('We set out');
    await vi.waitFor(async () => expect(await countInChat('The vale lies before you.')).toBe(1), { timeout: 120_000, interval: 500 });
    await recorded();

    expect([...results].filter(([, result]) => result?.error || result?.uncertain)).toEqual([]);
    expect(results.get('read_compendium')).toMatchObject({ type: 'Adventure' });
    expect(results.get('roll_table')?.result).toMatch(/^You find [1-6] coins\.$/);
    expect(results.get('before')).toMatchObject({
      units: 'miles', perSquare: 3, hexes: expect.any(String) as string,
      labels: [{ text: 'Old Mill', shown: false }, { text: 'Ambush', shown: false }],
    });
    expect(results.get('reveal_label')).toMatchObject({ text: 'Old Mill' });
    expect(results.get('move_token')).toMatchObject({ units: 'miles' });
    expect(results.get('rate_encounter')).toMatchObject({ rating: expect.any(String) as string, xp: 100 });

    // The player has the one label and no other, in a copy that is lit and holds nothing else of the adventure.
    const seen = await player.evaluate(() => {
      const { scenes } = game as unknown as {
        scenes: { active: { drawings: Iterable<{ text: string }>; journal: unknown; environment: { globalLight: { enabled: boolean } }; tokens: Iterable<{ name: string }> } };
      };
      const { drawings, journal, environment, tokens } = scenes.active;
      return { drawings: [...drawings].map(({ text }) => text), journal, lit: environment.globalLight.enabled, tokens: [...tokens].map(({ name }) => name).sort() };
    });
    expect(seen).toEqual({ drawings: ['Old Mill'], journal: null, lit: true, tokens: ['Mill Rat', 'Test Dwarf'] });

    // What the hex held is told again in a later turn.
    await type('We wait a while');
    await vi.waitFor(async () => expect(await countInChat('The road is quiet.')).toBe(1), { timeout: 60_000, interval: 500 });
    await recorded();
    expect(contexts.at(-1)).toContain('A broken cart');
    await stopDm();
  });
});

describe('a player who writes nonsense', () => {
  it('cannot stop the chat with a roll whose dice are broken', async () => {
    await player.evaluate(async (id) => {
      const { ChatMessage: Chat } = globalThis as unknown as { ChatMessage: { create: (data: object) => Promise<unknown> } };
      const term = { class: 'Die', evaluated: true, number: 1, faces: 20, modifiers: [], results: [null] };
      await Chat.create({ rolls: [JSON.stringify({ class: 'Roll', formula: '1d20', terms: [term], total: 5, evaluated: true })], flags: { [id]: { rollResult: 'made-up' } } });
    }, MODULE_ID);
    expect(await player.evaluate((id) => [...game.messages].filter(({ flags }) => flags[id]?.rollResult === 'made-up').length, MODULE_ID)).toBe(1);
    await type('Can you still hear me?');
    await arrives('Can you still hear me?');
  });
});

describe('recovering', () => {
  const signIns = () => loggedCount('The DM is signed in');

  it('reconnects after the service was away, with the chat of that time and no second sign-in', async () => {
    const before = signIns();
    await closeBridge();
    await type('Is anyone there?');
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(typedAs('Is anyone there?')).toHaveLength(0);
    await openBridge();
    await arrives('Is anyone there?');
    expect(typedAs('I open the door')).toHaveLength(1);
    expect(signIns()).toBe(before);
    expect((await post('once', 'You hear a click')).ok).toBe(true);
    expect(await countInChat('You hear a click')).toBe(1);
  });

  it('keeps the record and the missed chat over a restart of the keeper', async () => {
    const first = await post('before-restart', 'The torch goes out');
    await stopKeeper();
    await closeBridge();
    await type('I light another');
    await openBridge();
    startKeeper();
    await arrives('I light another');
    expect(typedAs('Is anyone there?')).toHaveLength(1);
    expect(await post('before-restart', 'The torch goes out')).toEqual(first);
    expect(await countInChat('The torch goes out')).toBe(1);
  });

  it('loads the page again after a short loss of the Foundry connection', async () => {
    // A second GM with a setting of its own, pointed at nothing so that it does not take over.
    const page = await visit(GAMEMASTER, {
      [`${MODULE_ID}.bridge`]: JSON.stringify({ url: 'ws://127.0.0.1:9', token: 'x' }),
    });
    await page.evaluate(() => {
      Object.assign(globalThis, { marker: true });
      (game.socket.io as unknown as { engine: { close: () => void } }).engine.close();
    });
    await page.waitForFunction(() => !('marker' in globalThis), null, { timeout: 30_000 });
    await gameReady(page);
    await page.context().close();
  });

  it('signs in again after the Foundry server crashed and came back', async () => {
    const first = await post('before-crash', 'The ground shakes');
    const before = signIns();
    await player.context().close();
    await killFoundry();
    await startFoundry();
    await vi.waitFor(() => expect(signIns()).toBeGreaterThan(before), { timeout: 200_000, interval: 500 });
    await healthy();
    player = await visit(PLAYER);
    expect(await post('before-crash', 'The ground shakes')).toEqual(first);
    expect(await countInChat('The ground shakes')).toBe(1);
    await type('We made it');
    await arrives('We made it');
  });
});
