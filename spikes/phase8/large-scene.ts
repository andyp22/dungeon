// Phase 8, step 6b: does Foundry stay quick with a scene of about 300 squares on a side?
// Run from the repository root, with Foundry closed:
//   node scripts/run-from-real-path.mjs node_modules/tsx/dist/cli.mjs spikes/phase8/large-scene.ts [columns x rows]...
// It uses the disposable world of the end-to-end tests and the module that is installed, and removes the
// world and its made-up pictures. No adventure is read.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { MAPS_FOLDER, MODULE_ID } from '@dungeon/shared';
import type { Browser } from 'playwright';
import { type ModuleClient, startBridge } from '../../service/src/bridge/server';
import { createSignIn } from '../../service/src/keeper/sign-in';

if (existsSync('.env')) process.loadEnvFile('.env');
const { FOUNDRY_URL, assertFoundryClosed, createWorld, dataPath, killFoundry, removeWorld, startFoundry } = await import('../../e2e/foundry');

const SIZES = process.argv.length > 2 ? process.argv.slice(2).map((size) => size.split('x').map(Number) as [number, number]) : ([[100, 100], [230, 300], [320, 320], [100, 100]] as [number, number][]);
const SQUARE = 50;
const LONGEST_PICTURE = 4_000;
const TOKEN = randomBytes(32).toString('hex');
const PASSWORD = randomBytes(12).toString('hex');
const DM = { user: 'Test DM', password: PASSWORD };
const BRIDGE_PORT = 3114;
const profileDir = mkdtempSync(join(tmpdir(), 'dungeon-spike8-'));
const maps = join(dataPath, 'Data', ...MAPS_FOLDER.split('/'));
const pictures: string[] = [];
const say = (label: string, value: unknown) => console.log(`${label}: ${JSON.stringify(value)}`);
const since = (start: number) => Math.round(performance.now() - start);

/** Rooms side by side, eight by eight, each with a gap in its upper and left wall: some hundred and thirty walls. */
function madeUp(columns: number, rows: number) {
  const [width, height] = [columns * SQUARE, rows * SQUARE];
  const [w, h] = [width / 8, height / 8].map(Math.floor) as [number, number];
  const walls: { c: [number, number, number, number]; kind: 'wall' }[] = [];
  const wall = (...c: [number, number, number, number]) => walls.push({ c: c.map(Math.round) as typeof c, kind: 'wall' });
  for (let i = 0; i <= 8; i++) {
    for (let k = 0; k < 8; k++) {
      if (i % 8 === 0) {
        wall(k * w, i * h, (k + 1) * w, i * h);
        wall(i * w, k * h, i * w, (k + 1) * h);
      } else {
        wall(k * w, i * h, k * w + w * 0.4, i * h);
        if (k % 2) wall(k * w + w * 0.6, i * h, (k + 1) * w, i * h);
        wall(i * w, k * h, i * w, k * h + h * 0.4);
        if (k % 2) wall(i * w, k * h + h * 0.6, i * w, (k + 1) * h);
      }
    }
  }
  const scale = LONGEST_PICTURE / Math.max(width, height);
  const canvas = createCanvas(Math.round(width * scale), Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#b8a888';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 20_000; i++) {
    ctx.fillStyle = `hsl(${(i * 37) % 60 + 20}, 30%, ${40 + (i * 13) % 35}%)`;
    ctx.fillRect((i * 7_919) % canvas.width, (i * 104_729) % canvas.height, 20, 20);
  }
  const file = `${randomBytes(16).toString('hex')}.webp`;
  mkdirSync(maps, { recursive: true });
  writeFileSync(join(maps, file), canvas.toBuffer('image/webp', 85));
  pictures.push(join(maps, file));
  return { file, width, height, gridSize: SQUARE, walls, lights: [], lit: true };
}

async function visit(browser: Browser, user: string, password: string) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${FOUNDRY_URL}/join`);
  await page.locator('select[name="userid"]').selectOption({ label: user });
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[name="join"]').click();
  await page.waitForFunction(() => (globalThis as { game?: { ready?: boolean } }).game?.ready === true, null, { timeout: 180_000 });
  await page.evaluate('globalThis.__name = (made) => made');
  return page;
}

let connected: ModuleClient | null = null;
assertFoundryClosed();
createWorld();
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const { chromium } = await import('playwright');
const browser = await chromium.launch({ channel: 'chromium', args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : [] });
let bridge: Awaited<ReturnType<typeof startBridge>> | null = null;
let session: { close: () => Promise<void> } | null = null;

try {
  say('processor', cpus()[0]?.model);
  await startFoundry();
  const admin = await visit(browser, 'Gamemaster', '');
  const hero = await admin.evaluate(async ({ password, module }) => {
    const g = globalThis as any;
    await g.game.user.update({ password });
    await g.User.create({ name: 'Test DM', password, role: 4 });
    const player = await g.User.create({ name: 'Test Player', password, role: 1 });
    await g.game.settings.set('dnd5e', 'rulesVersion', 'legacy');
    const actor = await g.Actor.create({ name: 'Hero', type: 'character', ownership: { default: 0, [player.id]: 3 }, prototypeToken: { actorLink: true, sight: { enabled: true, range: 0 } } });
    await player.update({ character: actor.id });
    await g.game.settings.set('core', 'moduleConfiguration', { [module]: true });
    return actor.id as string;
  }, { password: PASSWORD, module: MODULE_ID });
  await admin.context().close();

  bridge = await startBridge({
    host: '127.0.0.1', port: BRIDGE_PORT, token: TOKEN,
    onChat: async () => {}, onRoll: async () => {}, onAction: async () => {}, onFight: () => {}, onSettings: () => {},
    onConnect: (game) => void (connected = game),
    log: () => {},
  } as unknown as Parameters<typeof startBridge>[0]);
  session = await createSignIn({ foundry: { url: FOUNDRY_URL, ...DM }, bridge: { url: `ws://127.0.0.1:${BRIDGE_PORT}`, token: TOKEN }, profileDir })(new AbortController().signal);
  for (let i = 0; i < 100 && !connected; i++) await new Promise((resolve) => setTimeout(resolve, 200));
  if (!connected) throw new Error('the module did not connect');
  let count = 0;
  const run = async (name: string, args: object): Promise<{ ms: number; data?: any; error?: string }> => {
    const start = performance.now();
    const result = await bridge!.execute({ id: `spike-${++count}`, name, args } as never, connected!);
    return result.ok ? { ms: since(start), data: result.data } : { ms: since(start), error: result.error.message };
  };

  const player = await visit(browser, 'Test Player', PASSWORD);
  let errors = 0;
  player.on('pageerror', () => errors++);
  say('player\'s graphics', await player.evaluate(() => {
    const g = globalThis as any;
    const gl = g.canvas?.app?.renderer?.gl ?? g.document.createElement('canvas').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL), maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE) };
  }));

  for (const [columns, rows] of SIZES) {
    const map = madeUp(columns, rows);
    console.log(`\n===== ${columns} x ${rows} squares, ${map.width} x ${map.height} pixels, ${map.walls.length} walls`);
    const start = performance.now();
    const shown = await run('activate_scene', { map });
    say('DM: made and drawn', { ms: shown.ms, error: shown.error });
    if (shown.error) continue;
    await player.waitForFunction((id) => {
      const { canvas } = globalThis as any;
      return canvas.ready && canvas.scene?.id === id;
    }, shown.data.id, { timeout: 120_000 });
    say('player: canvas ready, from the start', { ms: since(start) });
    const at = { col: Math.floor(columns * 0.55), row: Math.floor(rows * 0.55) };
    const placed = await run('spawn', { creatureId: hero, count: 1, at, disposition: 'friendly', onMap: true });
    say('DM: character put on it', { ms: placed.ms, error: placed.error });
    const again = await player.evaluate(async (id) => {
      const g = globalThis as any;
      const began = performance.now();
      await g.canvas.draw(g.game.scenes.get(id));
      return Math.round(performance.now() - began);
    }, shown.data.id);
    say('player: drawn once more', { ms: again });
    say('player: sight', await player.evaluate(async (actorId) => {
      const g = globalThis as any;
      const { canvas, CONFIG } = g;
      const token = canvas.tokens.placeables.find((each: any) => each.actor?.id === actorId);
      token.control({ releaseOthers: true });
      await new Promise((done) => setTimeout(done, 1_000));
      const { x, y } = token.center;
      const radius = canvas.dimensions.maxR;
      let began = performance.now();
      const times = 100;
      for (let i = 0; i < times; i++) CONFIG.Canvas.polygonBackends.sight.create({ x: x + (i % 10), y, elevation: 0 }, { type: 'sight', radius, useThreshold: true });
      const polygon = (performance.now() - began) / times;
      began = performance.now();
      for (let i = 0; i < times; i++) CONFIG.Canvas.polygonBackends.move.testCollision({ x, y }, { x: x + 500, y: y + 40 * i }, { type: 'move', mode: 'any' });
      const collision = (performance.now() - began) / times;
      began = performance.now();
      for (let i = 0; i < 20; i++) {
        token.initializeVisionSource();
        canvas.perception.update({ refreshVision: true, refreshLighting: true });
        canvas.perception.applyRenderFlags();
        canvas.app.render();
      }
      const refresh = (performance.now() - began) / 20;
      return { hasSight: token.hasSight, sees: !!canvas.effects.visionSources.size, polygonMs: +polygon.toFixed(2), collisionMs: +collision.toFixed(3), wholeRefreshMs: +refresh.toFixed(1) };
    }, hero));
    const moves = [];
    for (const [col, row] of [[4, 0], [0, 4], [-6, -4], [2, 0]] as const) {
      at.col += col;
      at.row += row;
      const moved = await run('move_token', { creatureId: hero, path: [{ ...at }] });
      moves.push(moved.error ?? moved.ms);
    }
    say('DM: four moves of 4 to 6 squares, with their animation', moves);
    // The player moves it with the arrow keys, as they would, with frames counted.
    say('player: moves it 10 squares', await player.evaluate(async (actorId) => {
      const { canvas } = globalThis as any;
      const token = canvas.tokens.placeables.find((each: any) => each.actor?.id === actorId);
      const gaps: number[] = [];
      let last = performance.now();
      let isOn = true;
      const tick = () => {
        const now = performance.now();
        gaps.push(now - last);
        last = now;
        if (isOn) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const began = performance.now();
      for (const by of [1, -1, 1, -1, 1]) await token.document.update({ x: token.document.x + 2 * by * canvas.grid.size });
      const stored = performance.now() - began;
      await new Promise((done) => setTimeout(done, 1_500));
      isOn = false;
      gaps.sort((a, b) => a - b);
      return { storedMs: Math.round(stored), frames: gaps.length, medianFrameMs: +gaps[gaps.length >> 1]!.toFixed(1), slowestFrameMs: +gaps.at(-1)!.toFixed(1) };
    }, hero));
    say('player: pans and zooms', await player.evaluate(async () => {
      const { canvas } = globalThis as any;
      const { width, height } = canvas.dimensions;
      const began = performance.now();
      let frames = 0;
      let isOn = true;
      const tick = () => {
        frames++;
        if (isOn) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      await canvas.animatePan({ x: width * 0.2, y: height * 0.2, scale: 1, duration: 1_000 });
      await canvas.animatePan({ x: width / 2, y: height / 2, scale: 0.1, duration: 1_000 });
      await canvas.animatePan({ x: width * 0.55, y: height * 0.55, scale: 0.5, duration: 1_000 });
      isOn = false;
      return { framesASecond: Math.round((frames * 1_000) / (performance.now() - began)) };
    }));
    const [memory] = await Promise.all([player.evaluate(() => Math.round(((performance as any).memory?.usedJSHeapSize ?? 0) / 1e6))]);
    say('player: memory of the page, MB', memory);
    if (process.env.SHOTS) await player.screenshot({ path: join(process.env.SHOTS, `${columns}x${rows}-${count}.png`) });
  }
  say('\npage errors', errors);
} catch (error) {
  console.log(`FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await session?.close().catch(() => {});
  await bridge?.close();
  await browser.close();
  await killFoundry();
  removeWorld();
  for (const picture of pictures) rmSync(picture, { force: true });
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
