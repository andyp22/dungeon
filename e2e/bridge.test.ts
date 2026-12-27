import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ChatEvent, MODULE_ID } from '@dungeon/shared';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { installModule } from '../module/build/install.ts';
import { type Bridge, type ModuleClient, startBridge } from '../service/src/bridge/server';
import { gameStore } from '../service/src/db/store';
import { migrateDatabase } from '../service/src/db/migrate';
import { TIMING, createDungeonMaster } from '../service/src/dm/dungeon-master';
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
function startDm(script?: FakeStep[][], timing = TIMING) {
  if (!database || !connected) throw new Error('not ready');
  const { db } = database;
  dm = createDungeonMaster({
    storeFor: (game) => gameStore(db, game),
    provider: createFakeProvider(script),
    model: 'none',
    execute: (command, game) => (bridge ? bridge.execute(command, game) : Promise.reject(new Error('no bridge'))),
    log,
    timing,
  });
  dm.wake(connected);
}
async function stopDm() {
  await dm?.stop();
  dm = null;
}

const signIn = (who: { user: string; password: string } = DM) =>
  createSignIn({
    foundry: { url: FOUNDRY_URL, ...who },
    bridge: { url: `ws://127.0.0.1:${BRIDGE_PORT}`, token: TOKEN },
    profileDir,
  })(new AbortController().signal);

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

describe('rolls, state and compendiums', () => {
  /** Runs in the browser of a Game Master of their own, never the DM's. */
  const asGamemaster = async <Result>(work: (page: Page) => Promise<Result>) => {
    const page = await visit(GAMEMASTER);
    try {
      return await work(page);
    } finally {
      await page.context().close();
    }
  };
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
