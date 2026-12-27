// What happens to the headless DM when the Foundry server restarts? Run with no server already running.
import { DM, URL_BASE } from "./config.mjs";
import { bridgeServer, launch, login } from "./lib.mjs";
import { startServer } from "./server.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function start() {
  const server = startServer("ignore");
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${URL_BASE}/join`).then((r) => r.ok, () => false)) return server;
    await sleep(1000);
  }
  server.kill();
  throw new Error("server did not start");
}

let server = await start();
const browser = await launch();
const bridge = bridgeServer();
try {
  const dm = await login(browser, DM, { bridge: true });
  await bridge.waitFor((m) => m.type === "hello");
  server.kill(); // abrupt, like a crash
  await sleep(12_000); // Foundry's data folder lock goes stale after 10 s
  server = await start();
  await sleep(20_000);
  const state = await dm.page.evaluate(() => ({
    path: location.pathname,
    ready: globalThis.game?.ready ?? false,
    socket: globalThis.game?.socket?.connected ?? null,
  })).catch((error) => ({ error: error.message }));
  let bridgeAlive = true;
  bridge.send({ type: "ping", n: 999 });
  await bridge.waitFor((m) => m.type === "pong" && m.n === 999, 5000).catch(() => (bridgeAlive = false));
  console.log("20 s after the restart:", { ...state, moduleStillAnswersPings: bridgeAlive });

  await dm.context.close();
  await login(browser, DM, { bridge: true });
  console.log("a fresh login after the restart: ok");
} finally {
  await bridge.close();
  await browser.close();
  server.kill();
}
