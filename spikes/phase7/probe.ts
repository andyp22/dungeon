// Phase 7, step 1: do the Adventure compendiums of installed modules work with the commands as they are?
// Run from the repository root, with Foundry closed:
//   node scripts/run-from-real-path.mjs node_modules/tsx/dist/cli.mjs spikes/phase7/probe.ts <module id>...
// It uses the disposable world of the end-to-end tests and removes it. The person who runs this may be
// the player, so it prints counts and settings only, never a name or a text of an adventure.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODULE_ID } from '@dungeon/shared';
import type { Page } from 'playwright';
import { installModule } from '../../module/build/install.ts';
import { type ModuleClient, startBridge } from '../../service/src/bridge/server';
import { createSignIn } from '../../service/src/keeper/sign-in';

if (existsSync('.env')) process.loadEnvFile('.env');
const { FOUNDRY_URL, WORLD, assertFoundryClosed, createWorld, dataPath, killFoundry, removeWorld, startFoundry } = await import('../../e2e/foundry');

const modules = process.argv.slice(2);
const TOKEN = randomBytes(32).toString('hex');
const PASSWORD = randomBytes(12).toString('hex');
const DM = { user: 'Test DM', password: PASSWORD };
const BRIDGE_PORT = 3114;
const profileDir = mkdtempSync(join(tmpdir(), 'dungeon-spike7-'));

/** Every name the adventures hold, to take out of whatever is printed. */
const secret = new Set<string>();
const scrub = (text: string) => [...secret].sort((a, b) => b.length - a.length).reduce((all, name) => all.replaceAll(name, '«name»'), text);
const say = (label: string, value: unknown) => console.log(scrub(`${label}: ${JSON.stringify(value)}`));
const tally = <T>(list: T[], key: (item: T) => unknown) =>
  list.reduce<Record<string, number>>((all, item) => {
    const at = String(key(item));
    all[at] = (all[at] ?? 0) + 1;
    return all;
  }, {});

let connected: ModuleClient | null = null;
let count = 0;

async function visit(browser: import('playwright').Browser, user: string, password: string) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${FOUNDRY_URL}/join`);
  await page.locator('select[name="userid"]').selectOption({ label: user });
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[name="join"]').click();
  await page.waitForFunction(() => (globalThis as { game?: { ready?: boolean } }).game?.ready === true, null, { timeout: 180_000 });
  return page;
}

assertFoundryClosed();
installModule(fileURLToPath(new URL(`../../module/dist/${MODULE_ID}`, import.meta.url)), dataPath);
createWorld();
process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
const { chromium } = await import('playwright');
const browser = await chromium.launch({ channel: 'chromium' });
let bridge: Awaited<ReturnType<typeof startBridge>> | null = null;
let session: { close: () => Promise<void> } | null = null;

try {
  await startFoundry();
  const admin = await visit(browser, 'Gamemaster', '');
  await admin.evaluate(
    async ({ password, enable }) => {
      const world = (globalThis as any).game;
      await world.user.update({ password });
      await (globalThis as any).User.create({ name: 'Test DM', password, role: 4 });
      await (globalThis as any).User.create({ name: 'Test Player', password, role: 1 });
      await world.settings.set('dnd5e', 'rulesVersion', 'legacy');
      await world.settings.set('core', 'moduleConfiguration', Object.fromEntries(enable.map((id) => [id, true])));
    },
    { password: PASSWORD, enable: [MODULE_ID, ...modules] },
  );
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

  const page: Page = await visit(browser, 'Gamemaster', PASSWORD);
  // tsx marks named functions with a helper that the page does not have.
  await page.evaluate('globalThis.__name = (made) => made');
  let errors = 0;
  page.on('pageerror', () => errors++);

  const run = async (name: string, args: object): Promise<any> => {
    const result = await bridge!.execute({ id: `spike-${++count}`, name, args } as never, connected!);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error.message };
  };

  const { data: listed } = await run('list_compendiums', { page: 1 });
  for (const module of modules) {
    console.log(`\n===== ${module}`);
    const pack = listed.compendiums.find((each: any) => each.id.startsWith(`${module}.`));
    if (!pack) {
      say('no compendium', module);
      continue;
    }
    say('compendium', { type: pack.type, entries: pack.entries, rules: pack.rules });
    const hits: any[] = [];
    for (let at = 1, pages = 1; at <= pages; at++) {
      const found = await run('search_compendium', { query: '', compendium: pack.id, page: at });
      if (!found.ok) throw new Error(found.error);
      pages = found.data.pages;
      hits.push(...found.data.hits);
    }
    for (const { name } of hits) for (const part of String(name).split(' > ')) if (part.length > 3) secret.add(part);
    const of = (type: string) => hits.filter((hit) => hit.entry.split('.').at(-2) === type);
    say('entries by kind', tally(hits, (hit) => hit.entry.split('.').at(-2)));
    // As session zero looks for an adventure, and as the planner first reads one.
    const offered = await run('search_compendium', { query: '', type: 'Adventure', page: 1 });
    const own = offered.data.hits.filter((hit: any) => hit.compendium === pack.id);
    const listing = own[0] && (await run('read_compendium', { entry: own[0].entry, page: 1 }));
    say('adventure found', { all: offered.data.hits.length, ofThisModule: own.length, readAs: listing?.data?.type, pagesOfItsList: listing?.data?.pages });

    // Scenes: copy each with activate_scene, then look at what was made.
    const failed: string[] = [];
    const made: any[] = [];
    for (const hit of of('Scene')) {
      const shown = await run('activate_scene', { entry: hit.entry });
      if (!shown.ok) {
        failed.push(shown.error);
        continue;
      }
      made.push(await page.evaluate(async (id) => {
        const scene = (globalThis as any).game.scenes.get(id);
        const src = scene.background?.src;
        return {
          id, grid: scene.grid.type, size: scene.grid.size, units: scene.grid.units, distance: scene.grid.distance,
          picture: src ? (await fetch(src, { method: 'HEAD' })).status : 'none',
          seen: scene.tokenVision ? (scene.environment.globalLight.enabled ? 'lit' : 'DARK') : 'no vision',
          padding: scene.padding, sceneX: scene.dimensions.sceneX, sceneY: scene.dimensions.sceneY,
          tiles: scene.tiles.size, drawings: scene.drawings.size, folderKept: !!scene._source.folder,
        };
      }, shown.data.id));
    }
    say('scenes copied', { ok: made.length, failed: failed.length, errors: tally(failed, scrub) });
    say('scene settings', tally(made, (s) => `grid ${s.grid}, picture ${s.picture}, ${s.seen}, ${s.distance} ${s.units}, folder ${s.folderKept}`));

    // Actors.
    const read: any[] = [];
    for (const hit of of('Actor')) {
      const got = await run('read_compendium', { entry: hit.entry, page: 1 });
      read.push({ entry: hit.entry, type: hit.type, ok: got.ok, cr: got.data?.cr, xp: got.data?.xp, chars: got.data?.text.length, pages: got.data?.pages, error: got.error });
    }
    say('actors read', tally(read, (a) => `${a.type}, ${a.ok ? 'ok' : 'failed'}, cr ${a.cr === undefined ? 'none' : 'given'}, xp ${a.xp === undefined ? 'none' : 'given'}`));
    for (const type of new Set(read.map((a) => a.type))) {
      const one = read.find((a) => a.type === type);
      say(`spawn without a map (${type})`, await run('spawn', { entry: one.entry, count: 2, disposition: 'hostile', onMap: false }).then((r) => (r.ok ? 'ok' : r.error)));
    }
    const character = read.find((a) => a.type === 'character');
    if (character) say('companion from a character', await run('create_companion', { entry: character.entry }).then((r) => (r.ok ? 'ok' : r.error)));

    // Journal pages, what the scenes say of their light, and where a monster's experience is.
    const pages: string[] = [];
    for (const hit of of('JournalEntryPage')) pages.push(await run('read_compendium', { entry: hit.entry, page: 1 }).then((r) => (r.ok ? 'ok' : scrub(r.error))));
    say('journal pages read', tally(pages, (p) => p));
    say('as the adventure has them', await page.evaluate(async (collection) => {
      const g = globalThis as any;
      const [adventure] = await g.game.packs.get(collection).getDocuments();
      const raw = (document: any) => (document.toObject ? document.toObject() : document);
      const scenes = [...adventure.scenes].map(raw).map((s: any) =>
        `vision ${s.tokenVision}, globalLight ${s.environment?.globalLight?.enabled ?? s.globalLight}, darkness ${s.environment?.darknessLevel ?? s.darkness}, lights ${s.lights?.length}`);
      const monsters = [...adventure.actors].filter((a: any) => a.type === 'npc').map((a: any) =>
        `prepared xp ${typeof a.system?.details?.xp?.value}, stored xp ${typeof raw(a).system?.details?.xp?.value}`);
      const imported = [...g.game.actors].filter((a: any) => a.type === 'npc').map((a: any) => `xp once in the world ${typeof a.system.details.xp?.value}`);
      const count = (list: string[]) => list.reduce<Record<string, number>>((all, at) => ({ ...all, [at]: (all[at] ?? 0) + 1 }), {});
      // Which of the numbers dnd5e works out are there, on the actor as held and on one built from it.
      const has = (a: any) => {
        const activities = [...a.items].flatMap((item: any) => [...(item.system?.activities ?? [])]);
        return `ac ${typeof a.system.attributes.ac?.value}, hp ${typeof a.system.attributes.hp?.max}, save ${typeof a.system.abilities?.str?.save?.value}, ` +
          `xp ${typeof a.system.details.xp?.value}, activities ${activities.length > 0}, labelled ${activities.some((each: any) => each.labels?.toHit || each.labels?.save)}`;
      };
      const npcs = [...adventure.actors].filter((a: any) => a.type === 'npc');
      const held = count(npcs.map((a: any) => `${a.constructor.name}: ${has(a)}`));
      const before = g.game.actors.size;
      const built = count(npcs.map((a: any) => {
        const one = new g.CONFIG.Actor.documentClass(a.toObject());
        return `${one.constructor.name}: ${has(one)}`;
      }));
      const savedByBuilding = g.game.actors.size - before;
      return { scenes: count(scenes), monsters: count(monsters), imported: count(imported), held, built, savedByBuilding };
    }, pack.id));

    // A creature on the first square map and on the hex map, moved a few squares.
    for (const [label, scene] of [['square', made.find((s) => s.grid === 1)], ['hex', made.find((s) => s.grid > 1)]] as const) {
      if (!scene || !read[0]) continue;
      await run('activate_scene', { sceneId: scene.id });
      const placed = await run('spawn', { entry: read[0].entry, count: 2, disposition: 'friendly', onMap: true });
      say(`${label}: spawn on the map`, placed.ok ? placed.data.creatures.map((c: any) => c.at) : placed.error);
      if (!placed.ok) continue;
      const [first] = placed.data.creatures;
      const to = { col: first.at.col + 3, row: first.at.row + 2 };
      const moved = await run('move_token', { creatureId: first.id, path: [to] });
      say(`${label}: move 3 across and 2 down`, moved.ok ? { to: moved.data.to, reported: `${moved.data.distance} ${moved.data.units}` } : moved.error);
      // What the DM is told of the map, and whether its far corner can be reached.
      const { data: seen } = await run('read_scene', {});
      const { columns, rows, perSquare, units, hexes, labels = [] } = seen.scene;
      say(`${label}: read_scene`, { columns, rows, perSquare, units, hexes, labels: labels.length, labelsOffTheMap: labels.filter(({ at }: any) => at.col < 0 || at.row < 0 || at.col >= columns || at.row >= rows).length });
      const far = await run('move_token', { creatureId: first.id, path: [{ col: columns - 1, row: rows - 1 }] });
      say(`${label}: move to the far corner`, far.ok ? `${far.data.distance} ${far.data.units}` : far.error);
      say(`${label}: Foundry measures`, await page.evaluate(
        ({ from, until }) => {
          const { grid, dimensions: d } = (globalThis as any).canvas;
          // Squares are counted from the corner of the map, which on a hex map is not the canvas's first hex.
          const corner = grid.isHexagonal ? grid.getOffset({ x: d.sceneX + grid.size / 2, y: d.sceneY + grid.size / 2 }) : { i: 0, j: 0 };
          return grid.measurePath([from, until].map(({ col, row }) => ({ i: row + corner.i, j: col + corner.j }))).distance;
        },
        { from: first.at, until: to },
      ));
    }

    // The hex map's squares: there and back, and where the labels are.
    for (const scene of made.filter((s) => s.grid > 1)) {
      say('hex map', { size: scene.size, padding: scene.padding, sceneX: scene.sceneX, sceneY: scene.sceneY, tiles: scene.tiles, drawings: scene.drawings });
      await run('activate_scene', { sceneId: scene.id });
      say('hex coordinates and labels', await page.evaluate(
        async ({ sceneId, collection }) => {
          const g = globalThis as any;
          const scene = g.game.scenes.get(sceneId);
          const { grid, dimensions: d } = scene;
          const corner = grid.getOffset({ x: d.sceneX + grid.size / 2, y: d.sceneY + grid.size / 2 });
          const columns = Math.round(d.sceneWidth / grid.size);
          const rows = Math.round(d.sceneHeight / grid.size);
          let wrong = 0;
          for (let col = 0; col < columns; col++) {
            for (let row = 0; row < rows; row++) {
              const { x, y } = grid.getTopLeftPoint({ i: row + corner.i, j: col + corner.j });
              const back = grid.getOffset({ x: x + grid.size / 2, y: y + grid.size / 2 });
              if (back.i - corner.i !== row || back.j - corner.j !== col) wrong++;
            }
          }
          const last = grid.getOffset({ x: d.sceneX + d.sceneWidth - 1, y: d.sceneY + d.sceneHeight - 1 });
          const [adventure] = await g.game.packs.get(collection).getDocuments();
          const source = [...adventure.scenes].map((s: any) => (s.toObject ? s.toObject() : s)).find((s: any) => s.grid?.type > 1);
          const labels = (source?.drawings ?? []).map((drawing: any) => {
            const centre = { x: drawing.x + drawing.shape.width / 2, y: drawing.y + drawing.shape.height / 2 };
            // As the scene copy places it: the source may have had another padding.
            const at = grid.getOffset(centre);
            return { col: at.j - corner.j, row: at.i - corner.i };
          });
          return {
            corner, columns, rows, lastHexOnMap: { col: last.j - corner.j, row: last.i - corner.i }, hexesThatDoNotComeBack: wrong,
            sourcePadding: source?.padding, labels: labels.length, drawingsWithText: (source?.drawings ?? []).filter((each: any) => each.text).length, labelsOffTheMap: labels.filter((l: any) => l.col < 0 || l.row < 0 || l.col >= columns || l.row >= rows).length,
            labelHexes: new Set(labels.map((l: any) => `${l.col},${l.row}`)).size,
          };
        },
        { sceneId: scene.id, collection: pack.id },
      ));

      // Reveal every label, one of them twice, and see what a player is sent.
      const { data: seen } = await run('read_scene', {});
      const labels: any[] = seen.scene.labels ?? [];
      const revealed: any[] = [];
      for (const { id } of [...labels, ...labels.slice(0, 1)]) revealed.push(await run('reveal_label', { sceneId: scene.id, labelId: id }));
      const after = await run('read_scene', {});
      say('labels revealed', {
        labels: labels.length, shownBefore: labels.filter((each) => each.shown).length,
        ok: revealed.filter((each) => each.ok).length, failed: tally(revealed.filter((each) => !each.ok), (each) => scrub(each.error)),
        shownAfter: (after.data.scene.labels ?? []).filter((each: any) => each.shown).length,
      });
      const player = await visit(browser, 'Test Player', PASSWORD);
      say('as a player has them', await player.evaluate((id) => {
        const g = globalThis as any;
        const drawings = [...g.game.scenes.get(id).drawings];
        return {
          viewing: g.canvas.scene?.id === id, drawings: drawings.length, hidden: drawings.filter((each: any) => each.hidden).length,
          aboveFog: drawings.filter((each: any) => each.interface).length, onCanvasVisible: g.canvas.drawings.placeables.filter((each: any) => each.visible).length,
        };
      }, scene.id));
      await player.context().close();
    }

    // Tables: can each be read, does its die find a row, and how are dice written in the rows.
    const tables = of('RollTable');
    // roll_table, several times on each: counts only.
    const rolls: any[] = [];
    for (const hit of tables) for (let n = 0; n < 5; n++) rolls.push(await run('roll_table', { entry: hit.entry }));
    const given = rolls.filter((each) => each.ok).map((each) => each.data.text as string);
    if (tables.length) {
      say('tables rolled', {
        rolls: rolls.length, failed: tally(rolls.filter((each) => !each.ok), (each) => scrub(each.error)),
        empty: given.filter((text) => !text).length, longest: Math.max(0, ...given.map((text) => text.length)),
        withDiceLeft: given.filter((text) => text.includes('[[')).length, withLinks: given.filter((text) => /\[[A-Za-z]+\.|@UUID/.test(text)).length,
      });
    }
    if (tables.length) {
      const sample = await run('read_compendium', { entry: tables[0].entry, page: 1 });
      say('a table read', sample.ok ? { chars: sample.data.text.length, pages: sample.data.pages } : sample.error);
      say('tables', await page.evaluate(async (collection) => {
        const g = globalThis as any;
        const [adventure] = await g.game.packs.get(collection).getDocuments();
        const all = [...adventure.tables].map((t: any) => (t.toObject ? t.toObject() : t));
        const out = { links: {} as Record<string, number>, tables: all.length, formulaFails: 0, facesWithoutARow: 0, tablesWithGaps: 0, facesWithTwoRows: 0, inline: {} as Record<string, number>, inlineFails: 0 };
        for (const table of all) {
          let top = 0;
          try {
            top = (await new g.Roll(table.formula).evaluate({ maximize: true })).total;
          } catch {
            out.formulaFails++;
            continue;
          }
          let gaps = 0;
          for (let face = 1; face <= top; face++) {
            const rows = table.results.filter((r: any) => r.range[0] <= face && face <= r.range[1]).length;
            if (rows === 0) gaps++;
            if (rows > 1) out.facesWithTwoRows++;
          }
          out.facesWithoutARow += gaps;
          if (gaps) out.tablesWithGaps++;
          for (const result of table.results) {
            // What a row points to: only the shape of the id, and whether it is in the adventure.
            const link: string | undefined = result.documentUuid;
            if (link) {
              const [first, ...rest] = link.split('.');
              const shape = first === 'Compendium' ? 'compendium' : `world ${first}, ${[...adventure.tables, ...adventure.actors, ...adventure.items, ...adventure.journal, ...adventure.scenes].some((each: any) => each._id === rest[0]) ? 'held by the adventure' : 'not in it'}`;
              out.links[shape] = (out.links[shape] ?? 0) + 1;
            }
            for (const [, command, formula] of [result.name, result.text, result.description].filter(Boolean).join(' ').matchAll(/\[\[(\/\w+ )?([^\]]*)\]\]/g)) {
              const plain = /^[\dd+\-*/ ().]+$/.test(formula);
              const shape = `[[${command ?? ''}${plain ? formula.replace(/\d+/g, '#') : 'other'}]]`;
              out.inline[shape] = (out.inline[shape] ?? 0) + 1;
              if (!g.Roll.validate(formula)) out.inlineFails++;
            }
          }
        }
        return out;
      }, pack.id));
    }
  }
  say('\npage errors', errors);
} catch (error) {
  console.log(scrub(`FAILED: ${error instanceof Error ? error.message : String(error)}`));
  process.exitCode = 1;
} finally {
  await session?.close().catch(() => {});
  await bridge?.close();
  await browser.close();
  await killFoundry();
  removeWorld();
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
