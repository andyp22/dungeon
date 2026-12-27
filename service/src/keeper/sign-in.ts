import { BRIDGE_SETTING, MODULE_ID } from '@dungeon/shared';
import type { BrowserContext, Page } from 'playwright';
import type { Session } from './keeper';

const STATUS_TIMEOUT_MS = 5_000;
const PAGE_TIMEOUT_MS = 30_000;
/** A world with many modules loads slowly. */
const WORLD_TIMEOUT_MS = 180_000;

export interface SignInOptions {
  foundry: { url: string; user: string; password: string };
  /** Given to the module through the browser's local storage. */
  bridge: { url: string; token: string };
  /** The browser profile. It holds the module's record of applied commands, so it must be kept. */
  profileDir: string;
}

/** What the page must have for the module to connect. Runs in the browser. */
interface PageGame {
  ready?: boolean;
  user: { hasRole: (role: string) => boolean };
  world: { id: string };
  modules: Map<string, { active: boolean }>;
}

async function worldId(status: URL): Promise<string> {
  let response: Response;
  try {
    response = await fetch(status, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
  } catch {
    throw new Error(`Foundry does not answer at ${status.origin}. Is it running?`);
  }
  const { active, world } = response.ok ? ((await response.json()) as { active?: boolean; world?: string }) : {};
  if (!active || !world) throw new Error('Foundry is running, but no world is. Launch your world.');
  return world;
}

async function launch(profileDir: string): Promise<BrowserContext> {
  // The browser is inside node_modules, and Playwright reads this when it is loaded.
  process.env.PLAYWRIGHT_BROWSERS_PATH = '0';
  const { chromium } = await import('playwright');
  try {
    return await chromium.launchPersistentContext(profileDir, {
      channel: 'chromium',
      viewport: { width: 1600, height: 900 },
      // Uses the real graphics card. Checked on Windows only; elsewhere Chromium decides.
      args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : [],
      // The service closes the browser itself.
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  } catch (error) {
    if (!String(error).includes("Executable doesn't exist")) throw error;
    throw new Error('The browser is not installed. Run: npm run browser:install', { cause: error });
  }
}

/** Fills in Foundry's join page (13.351, `templates/setup/parts/join-form.hbs`). */
async function join(page: Page, { url, user, password }: SignInOptions['foundry'], world: string) {
  await page.goto(new URL('join', url).href, { timeout: PAGE_TIMEOUT_MS });
  const select = page.locator('select[name="userid"]');
  await select.waitFor({ timeout: PAGE_TIMEOUT_MS });
  const users = await select.locator('option').evaluateAll((options) =>
    (options as unknown as { value: string; label: string; disabled: boolean }[]).map(({ value, label, disabled }) => ({
      value,
      label,
      disabled,
    })),
  );
  const dm = users.find(({ value, label }) => value && label.trim() === user.trim());
  if (!dm) throw new Error(`World ${world} has no user named "${user}". Create it, or correct FOUNDRY_DM_USER.`);
  if (dm.disabled) throw new Error(`"${user}" is already signed in elsewhere. Close that browser; only the service may use this user.`);

  await select.selectOption(dm.value);
  await page.locator('input[name="password"]').fill(password);
  const [answer] = await Promise.all([
    page.waitForResponse(
      (response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/join'),
      { timeout: PAGE_TIMEOUT_MS },
    ),
    page.locator('button[name="join"]').click(),
  ]);
  if (answer.ok()) return;
  const reason = await answer.text();
  throw new Error(
    reason.includes('InvalidPassword')
      ? `Foundry refused the password of "${user}". Check FOUNDRY_DM_PASSWORD.`
      : `Foundry refused to sign in "${user}": ${reason}`,
  );
}

async function checkWorld(page: Page, user: string) {
  await page.waitForFunction(() => (globalThis as unknown as { game?: PageGame }).game?.ready === true, null, {
    timeout: WORLD_TIMEOUT_MS,
  });
  const found = await page.evaluate((moduleId) => {
    const { game } = globalThis as unknown as { game: PageGame };
    return {
      world: game.world.id,
      gamemaster: game.user.hasRole('GAMEMASTER'),
      module: game.modules.get(moduleId)?.active,
    };
  }, MODULE_ID);
  if (!found.gamemaster) throw new Error(`"${user}" is not a Game Master in world ${found.world}. Change the user's role.`);
  if (found.module === undefined) {
    throw new Error('Foundry does not know the module. Run npm run module:install, then restart Foundry.');
  }
  if (!found.module) {
    throw new Error(
      `The module is not enabled in world ${found.world}. Enable "Claude Dungeon Master" under Game Settings, Manage Modules.`,
    );
  }
}

/** Signs in to Foundry as the DM, in a headless browser with the canvas on. */
export function createSignIn({ foundry, bridge, profileDir }: SignInOptions) {
  const base = { ...foundry, url: foundry.url.replace(/\/*$/, '/') };
  /** Playwright quotes what it typed when it fails. */
  const clean = (error: unknown) => {
    const [line = ''] = (error instanceof Error ? error.message : String(error)).split('\n');
    return new Error(line.replaceAll(foundry.password, '***').replaceAll(bridge.token, '***'));
  };

  return async (signal: AbortSignal): Promise<Session> => {
    const world = await worldId(new URL('api/status', base.url));
    const context = await launch(profileDir).catch((error: unknown) => {
      throw clean(error);
    });
    const close = () => context.close();
    const abort = () => void close().catch(() => {});
    signal.addEventListener('abort', abort);
    try {
      if (signal.aborted) throw new Error('stopped');
      await context.addInitScript(
        ({ origin, settings }) => {
          // Never hand the token to another site.
          const page = globalThis as unknown as {
            location: { origin: string };
            localStorage: { setItem: (key: string, value: string) => void };
          };
          if (page.location.origin !== origin) return;
          for (const [key, value] of Object.entries(settings)) page.localStorage.setItem(key, value);
        },
        {
          origin: new URL(base.url).origin,
          settings: {
            // With the canvas off, Foundry applies deletes and then throws.
            'core.noCanvas': 'false',
            [`${MODULE_ID}.${BRIDGE_SETTING}`]: JSON.stringify(bridge),
          },
        },
      );
      const page = context.pages()[0] ?? (await context.newPage());
      const gone = new Promise<string>((resolve) => {
        page.on('crash', () => resolve('the page crashed'));
        page.on('close', () => resolve('the page closed'));
        context.on('close', () => resolve('the browser closed'));
      });
      await join(page, base, world);
      await checkWorld(page, foundry.user);
      return { gone, close };
    } catch (error) {
      await close().catch(() => {});
      throw clean(error);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };
}
