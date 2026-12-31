/** The world in which maps are checked, while its Foundry runs. Checked against Foundry 13.351 and `dnd5e` 5.2.5. */
import { MODULE_ID } from '@dungeon/shared';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { type Bridge, type ModuleClient, startBridge } from '../bridge/server';
import type { Session } from '../keeper/keeper';
import { createSignIn } from '../keeper/sign-in';
import { type Folders, createWorld, startServer } from './foundry';
import { type Made, lookAtAll } from './review';
import { REVIEW_GAME, REVIEW_WORLD, type ReviewWorld } from './run';

const CHECKER = 'Checker';
const PLAYER = 'Player';
const TESTER = 'Tester';
const LOAD_MS = 180_000;
const DRAW_MS = 120_000;
/** Until lights, fog and pictures have settled after a scene was drawn. */
const SETTLE_MS = 1_500;
/** How many squares the player's picture is wide at the most, so that one can see how large the character is. */
const ACROSS = 40;
/** Only the scene, without Foundry's windows over it. */
const ONLY_SCENE = 'body > :not(#board) { display: none !important; }';

interface Doc {
  id: string;
  name: string;
  update: (data: object, options?: object) => Promise<unknown>;
  delete: () => Promise<unknown>;
}
interface Scene extends Doc {
  active: boolean;
  grid: { type: number; size: number; distance: number };
  dimensions: { sceneWidth: number; sceneHeight: number };
  walls: Iterable<{ door: number }>;
  tokens: Iterable<TokenDoc>;
  activate: () => Promise<unknown>;
}
interface TokenDoc extends Doc {
  width: number;
  _source: { x: number; y: number };
  move: (to: object, options: object) => Promise<boolean>;
}
interface Token {
  w: number;
  center: { x: number; y: number };
  actor: Doc | null;
  document: TokenDoc;
  movementAnimationPromise: Promise<unknown> | null;
  control: (options: object) => boolean;
}
type Making = { create: (data: object, options?: object) => Promise<Doc> };
/** What is used of the page. The functions given to `evaluate` run in it. */
interface InPage {
  game: {
    ready?: boolean;
    paused: boolean;
    user: Doc;
    users: Iterable<Doc>;
    scenes: Map<string, Scene>;
    settings: { set: (scope: string, key: string, value: unknown) => Promise<unknown> };
    togglePause: (pause: boolean, options: object) => unknown;
  };
  canvas: {
    ready: boolean;
    scene: Scene | null;
    dimensions: { width: number; height: number };
    controls: { cursors: { visible: boolean } };
    walls: { activate: () => unknown };
    tokens: { placeables: Token[]; activate: () => unknown; releaseAll: () => unknown; moveMany: (by: { dx: number; dy: number }) => Promise<unknown> };
    pan: (view: { x: number; y: number; scale: number }) => unknown;
  };
  User: Making;
  Actor: Making;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const graphics = process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : [];

async function launch(): Promise<Browser> {
  // The browser is inside node_modules, and Playwright reads this when it is loaded.
  process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
  const { chromium } = await import('playwright');
  try {
    return await chromium.launch({ channel: 'chromium', args: graphics, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  } catch (error) {
    if (!String(error).includes("Executable doesn't exist")) throw error;
    throw new Error('The browser is not installed. Run: npm run browser:install', { cause: error });
  }
}

/** Signs in with a new browser profile, as somebody does who opens the world for the first time. */
async function visit(browser: Browser, url: string, user: string, password: string): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  // `tsx` wraps functions that have a name in this, also those that are sent to the page.
  await context.addInitScript('globalThis.__name = (made) => made');
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(`${url}/join`);
  await page.locator('select[name="userid"]').selectOption({ label: user });
  await page.locator('input[name="password"]').fill(password);
  const [answer] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/join')),
    page.locator('button[name="join"]').click(),
  ]);
  if (!answer.ok()) throw new Error(`Foundry refused to sign in ${user}.`);
  await page.waitForFunction(() => (globalThis as unknown as InPage).game?.ready === true, null, { timeout: LOAD_MS });
  return { page, errors };
}

/** As the Game Master that a new world has: the users, the character and the settings. */
const setUp = (page: Page, given: { userId: string; password: string; module: string; checker: string; player: string; tester: string }) =>
  page.evaluate(async ({ userId, password, module, checker, player, tester }) => {
    const { User, Actor, game } = globalThis as unknown as InPage;
    await User.create({ _id: userId, name: checker, password, role: 4 }, { keepId: true });
    const owner = await User.create({ name: player, role: 1 });
    await game.settings.set('dnd5e', 'rulesVersion', 'legacy');
    const actor = await Actor.create({
      name: tester,
      type: 'character',
      ownership: { default: 0, [owner.id]: 3 },
      system: { attributes: { hp: { value: 10, max: 10 }, movement: { walk: 30 } }, traits: { size: 'med' } },
      prototypeToken: { name: tester, width: 1, height: 1, actorLink: true, disposition: 1, sight: { enabled: true, range: 0 } },
    });
    await owner.update({ character: actor.id });
    await game.settings.set('core', 'moduleConfiguration', { [module]: true });
    return actor.id;
  }, given);

export async function openReviewWorld(folders: Folders, signal?: AbortSignal): Promise<ReviewWorld> {
  const password = randomBytes(12).toString('hex');
  const token = randomBytes(32).toString('hex');
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let browser: Browser | undefined;
  let bridge: Bridge | undefined;
  let session: Session | undefined;
  let connected: ModuleClient | undefined;
  let profileDir: string | undefined;
  /** That of the finished world. Until then only the module's browser can sign in. */
  let given: string | undefined;
  // Whatever waits for a page then fails at once.
  signal?.addEventListener('abort', () => void browser?.close().catch(() => {}));

  const disconnect = async () => {
    await session?.close().catch(() => {});
    await bridge?.close();
    session = bridge = undefined;
  };
  const close = async () => {
    await disconnect().catch(() => {});
    await browser?.close().catch(() => {});
    await server?.kill();
    if (profileDir) await rm(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  };

  try {
    createWorld(folders, REVIEW_WORLD);
    browser = await launch();
    server = await startServer(folders, REVIEW_WORLD, signal);
    const { url } = server;
    signal?.throwIfAborted();
    const { page: first } = await visit(browser, url, 'Gamemaster', '');
    const tester = await setUp(first, { userId: REVIEW_GAME.userId, password, module: MODULE_ID, checker: CHECKER, player: PLAYER, tester: TESTER });
    await first.context().close();

    const nothing = () => Promise.resolve();
    bridge = await startBridge({
      host: '127.0.0.1', port: 0, token, onChat: nothing, onRoll: nothing, onAction: nothing, onFight: () => {}, onSettings: () => {}, log: () => {},
      onConnect: (client) => (connected = client),
    });
    const link = bridge;
    profileDir = await mkdtemp(join(tmpdir(), 'dungeon-review-'));
    session = await createSignIn({ foundry: { url, user: CHECKER, password }, bridge: { url: `ws://127.0.0.1:${link.port}`, token }, profileDir })(signal ?? new AbortController().signal);
    for (let i = 0; i < 150 && !connected; i++) {
      const blocked = link.blocked();
      if (blocked) throw new Error(blocked);
      await wait(200);
    }
    if (connected?.userId !== REVIEW_GAME.userId || connected.worldId !== REVIEW_GAME.worldId) throw new Error('The module did not connect from the world.');

    const visitors = browser;
    return {
      tester,
      execute: (command) => link.execute(command, REVIEW_GAME),

      async finish(made, chosen) {
        await disconnect();
        const { page } = await visit(visitors, url, CHECKER, password);
        await page.evaluate(async (scenes) => {
          const { game } = globalThis as unknown as InPage;
          for (const [i, { number, sceneId }] of scenes.entries()) {
            // The player may look at all of them without the Game Master, who else would have to be asked for each.
            await game.scenes.get(sceneId)?.update({ name: `Map ${number}`, navigation: true, navOrder: (i + 1) * 10, ownership: { default: 2 } });
          }
          await game.scenes.get(scenes[0]!.sceneId)?.activate();
          // The one that Foundry puts into every new world.
          for (const scene of [...game.scenes.values()]) if (!scenes.some(({ sceneId }) => sceneId === scene.id)) await scene.delete();
          for (const user of [...game.users]) if (user.name === 'Gamemaster') await user.delete();
        }, made.map(({ number, sceneId = '' }) => ({ number, sceneId })));
        // Foundry never tells the page of a password, so `diff` must not leave it out as no change. It signs the user
        // out, so the own one is last, which can end the page before it answers. Whether it worked shows below.
        await page.evaluate(async ({ password: next, player }) => {
          const { game } = globalThis as unknown as InPage;
          for (const user of game.users) if (user.name === player) await user.update({ password: next }, { diff: false });
          await game.user.update({ password: next }, { diff: false });
        }, { password: chosen, player: PLAYER }).catch(() => {});
        await page.context().close();
        // As the user will, and without the service.
        for (const user of [PLAYER, CHECKER]) {
          const { page: again } = await visit(visitors, url, user, chosen);
          await again.context().close();
        }
        given = chosen;
      },

      look: (made, save) => lookAt(visitors, url, given ?? '', made, save, signal),

      close: async () => {
        // Foundry closes its databases with the world. If that fails, they are as after a crash, which they survive.
        try {
          await disconnect();
          if (given === undefined) return await close();
          const { page } = await visit(visitors, url, CHECKER, given);
          await page.request.post(`${url}/setup`, { data: { shutdown: true }, maxRedirects: 0 });
          for (let i = 0; i < 20; i++) {
            const { active } = (await fetch(`${url}/api/status`).then((response) => response.json())) as { active: boolean };
            if (!active) break;
            await wait(500);
          }
        } catch {
          // Then it is ended below.
        }
        await close();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

const WAYS = { up: [0, -1], 'up right': [1, -1], right: [1, 0], 'down right': [1, 1], down: [0, 1], 'down left': [-1, 1], left: [-1, 0], 'up left': [-1, -1] };

/** Which way the player can take a step from where the character stands, as with the arrow keys. */
async function stepsOf(player: Page, checker: Page, sceneId: string) {
  const found: Record<string, 'moved' | 'blocked'> = {};
  for (const [name, by] of Object.entries(WAYS)) {
    const { from, hasMoved } = await player.evaluate(async ({ tester, by: [dx = 0, dy = 0] }) => {
      const { canvas } = globalThis as unknown as InPage;
      const token = canvas.tokens.placeables.find(({ actor }) => actor?.name === tester)!;
      const { x, y } = token.document._source;
      await canvas.tokens.moveMany({ dx, dy });
      await token.movementAnimationPromise;
      const { size } = canvas.scene!.grid;
      // Past a corner Foundry can let a slanted step end beside its square. That is not where it was to go.
      const { _source: at } = token.document;
      return { from: { x, y }, hasMoved: at.x === x + dx * size && at.y === y + dy * size };
    }, { tester: TESTER, by });
    found[name] = hasMoved ? 'moved' : 'blocked';
    // Put back by the Game Master, whom no wall stops.
    await checker.evaluate(async ({ id, to }) => {
      const [token] = [...(globalThis as unknown as InPage).game.scenes.get(id)!.tokens];
      if (!token) return;
      if (token._source.x !== to.x || token._source.y !== to.y) await token.move({ ...to, action: 'displace' }, { animate: false, autoRotate: false });
      await token.update({ rotation: 0 }, { animate: false });
    }, { id: sceneId, to: from });
    await player.waitForFunction(({ tester, to }) => {
      const at = (globalThis as unknown as InPage).canvas.tokens.placeables.find(({ actor }) => actor?.name === tester)?.document._source;
      return at?.x === to.x && at.y === to.y;
    }, { tester: TESTER, to: from }, { timeout: 10_000 });
  }
  return found;
}

async function lookAt(browser: Browser, url: string, password: string, made: Made[], save: (name: string, picture: Buffer) => Promise<void>, signal?: AbortSignal) {
  const checker = await visit(browser, url, CHECKER, password);
  // So that none is active when the first is timed.
  await checker.page.evaluate(async () => {
    const { game } = globalThis as unknown as InPage;
    game.togglePause(false, { broadcast: true });
    for (const scene of game.scenes.values()) if (scene.active) await scene.update({ active: false });
  });
  const player = await visit(browser, url, PLAYER, password);
  const results = await lookAtAll(made, async ({ number, sceneId = '', isFree }, result) => {
    checker.errors.length = player.errors.length = 0;
    const ready = async (page: Page) => {
      await page.waitForFunction((id) => {
        const { canvas } = globalThis as unknown as InPage;
        return canvas.ready && canvas.scene?.id === id;
      }, sceneId, { timeout: DRAW_MS });
      return performance.now();
    };
    let drew = true;
    let seconds: number | null = null;
    try {
      const began = performance.now();
      const [end] = await Promise.all([
        ready(player.page), ready(checker.page),
        checker.page.evaluate(async (id) => void (await (globalThis as unknown as InPage).game.scenes.get(id)?.activate()), sceneId),
      ]);
      seconds = Math.round((end - began) / 100) / 10;
    } catch {
      drew = false;
    }
    if (!drew) {
      Object.assign(result, { drewWithoutErrors: false, errors: ['it was not drawn in time', ...player.errors, ...checker.errors] });
      return;
    }

    await checker.page.evaluate(() => {
      const { canvas } = globalThis as unknown as InPage;
      canvas.tokens.releaseAll();
      canvas.controls.cursors.visible = false;
      canvas.walls.activate();
      canvas.pan({ x: canvas.dimensions.width / 2, y: canvas.dimensions.height / 2, scale: 0 });
    });
    const seen = await player.page.evaluate(({ tester, across }) => {
      const { canvas } = globalThis as unknown as InPage;
      const { scene, dimensions: { width, height } } = canvas;
      const token = canvas.tokens.placeables.find(({ actor }) => actor?.name === tester);
      token?.control({ releaseOthers: true });
      canvas.controls.cursors.visible = false;
      const { size, type, distance } = scene!.grid;
      canvas.pan(token ? { ...token.center, scale: (globalThis as unknown as { innerWidth: number }).innerWidth / (across * size) } : { x: width / 2, y: height / 2, scale: 0 });
      const isPlay = type !== 0;
      const walls = [...scene!.walls];
      return {
        use: isPlay ? 'play' : 'picture',
        columns: isPlay ? Math.round((scene!.dimensions.sceneWidth / size) * 100) / 100 : null,
        rows: isPlay ? Math.round((scene!.dimensions.sceneHeight / size) * 100) / 100 : null,
        feet: isPlay ? distance : null,
        walls: walls.filter(({ door }) => !door).length,
        doors: walls.filter(({ door }) => door).length,
        tokenSquares: token ? Math.round((token.w / size) * 100) / 100 : null,
      };
    }, { tester: TESTER, across: ACROSS });
    Object.assign(result, seen, { secondsToReady: seconds, testerFree: isFree ?? null });
    await wait(SETTLE_MS);
    await save(`${number}-player.png`, await player.page.screenshot({ style: ONLY_SCENE }));
    await save(`${number}-walls.png`, await checker.page.screenshot({ style: ONLY_SCENE }));
    const noteErrors = () => {
      const errors = [...player.errors, ...checker.errors];
      Object.assign(result, { drewWithoutErrors: !errors.length, errors });
    };
    noteErrors();

    result.moves = seen.tokenSquares === null ? null : await stepsOf(player.page, checker.page, sceneId);
    noteErrors();
  }, signal);
  await checker.page.evaluate(async (id) => {
    const { canvas, game } = globalThis as unknown as InPage;
    canvas.tokens.activate();
    await game.scenes.get(id)?.activate();
  }, made[0]!.sceneId!);
  await player.page.context().close();
  await checker.page.context().close();
  return results;
}
