/** A browser that signs in to a world whose Foundry was started here, and closes that world. Checked against Foundry 13.351. */
import type { Browser, Page } from 'playwright';

const LOAD_MS = 180_000;
export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const graphics = process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : [];

export async function launch(): Promise<Browser> {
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
export async function visit(browser: Browser, url: string, user: string, password: string): Promise<{ page: Page; errors: string[] }> {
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
  await page.waitForFunction(() => (globalThis as unknown as { game?: { ready?: boolean } }).game?.ready === true, null, { timeout: LOAD_MS });
  return { page, errors };
}

/** The names on the page on which one signs in. */
export async function usersOf(browser: Browser, url: string): Promise<string[]> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${url}/join`);
    const options = page.locator('select[name="userid"] option');
    await options.first().waitFor({ state: 'attached' });
    return (await options.allTextContents()).map((name) => name.trim()).filter(Boolean);
  } finally {
    await context.close();
  }
}

/** As a Game Master, whose page it is. Foundry closes its databases with the world. Whether it is closed. */
export async function shutWorld(page: Page, url: string): Promise<boolean> {
  await page.request.post(`${url}/setup`, { data: { shutdown: true }, maxRedirects: 0 });
  for (let i = 0; i < 20; i++) {
    const { active } = (await fetch(`${url}/api/status`).then((response) => response.json())) as { active: boolean };
    if (!active) return true;
    await wait(500);
  }
  return false;
}
