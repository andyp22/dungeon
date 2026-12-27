process.env.PLAYWRIGHT_BROWSERS_PATH = "0";
const { chromium } = await import("playwright");
const { WebSocketServer } = await import("ws");
import { BRIDGE_PORT, BRIDGE_TOKEN, ID, URL_BASE } from "./config.mjs";

export function launch() {
  return chromium.launch({
    channel: "chromium", // the new headless mode, which can use the GPU
    args: ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"],
  });
}

/** Signs a user in through /join and waits for the game to be ready. */
export async function login(browser, user, { noCanvas = false, bridge = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const settings = { "core.noCanvas": String(noCanvas) };
  if (bridge) {
    settings[`${ID}.bridge`] = JSON.stringify({ url: `ws://127.0.0.1:${BRIDGE_PORT}`, token: BRIDGE_TOKEN });
  }
  await context.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
  }, settings);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.goto(`${URL_BASE}/join`);
  const select = page.locator('select[name="userid"]');
  await select.waitFor();
  await select.selectOption({ label: user.name });
  await page.locator('input[name="password"]').fill(user.password);
  await page.locator('button[name="join"]').click();
  await ready(page);
  return { context, page, errors };
}

export function ready(page) {
  return page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 180_000 });
}

/** The stand-in for the local service. Rejects a wrong token. */
export function bridgeServer() {
  const server = new WebSocketServer({ host: "127.0.0.1", port: BRIDGE_PORT });
  const received = [];
  let client = null;
  server.on("connection", (socket, request) => {
    socket.on("message", (data) => {
      const message = JSON.parse(data);
      if (message.type === "hello") {
        if (message.token !== BRIDGE_TOKEN) return socket.close();
        client = socket;
        received.push({ ...message, token: undefined, origin: request.headers.origin, at: Date.now() });
        return;
      }
      if (socket === client) received.push({ ...message, at: Date.now() });
    });
  });
  return {
    received,
    send: (message) => client?.send(JSON.stringify(message)),
    drop: () => client?.terminate(),
    async waitFor(predicate, timeout = 15_000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const found = received.find(predicate);
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("timed out waiting for a bridge message");
    },
    close: () => new Promise((resolve) => {
      for (const socket of server.clients) socket.terminate();
      server.close(resolve);
    }),
  };
}
