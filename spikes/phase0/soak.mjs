// Does a headless DM login stay connected? Pings through the module every 10 s and checks Foundry's socket.
import { DM } from "./config.mjs";
import { bridgeServer, launch, login } from "./lib.mjs";

const minutes = Number(process.env.MINUTES ?? 30);
const browser = await launch();
const bridge = bridgeServer();
try {
  const clients = {
    canvasOn: await login(browser, DM, { bridge: true }),
    canvasOff: await login(browser, { name: "Gamemaster", password: "" }, { noCanvas: true }),
  };
  await bridge.waitFor((m) => m.type === "hello");
  const start = Date.now();
  let sent = 0;
  let missed = 0;
  while (Date.now() - start < minutes * 60_000) {
    const n = ++sent;
    bridge.send({ type: "ping", n });
    await bridge.waitFor((m) => m.type === "pong" && m.n === n, 5000).catch(() => missed++);
    if (n % 30 === 1) {
      const state = {};
      for (const [name, { page }] of Object.entries(clients)) {
        state[name] = await page.evaluate(async () => ({
          socket: game.socket.connected,
          // A real round trip to the Foundry server, not just the socket's own flag.
          roundTrip: await new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), 5000);
            game.socket.emit("time", () => { clearTimeout(timer); resolve(true); });
          }),
          heapMB: Math.round(performance.memory.usedJSHeapSize / 2 ** 20),
          bridgeCloses: globalThis.dungeonSpike.closes,
        }));
      }
      console.log(JSON.stringify({ minute: Math.round((Date.now() - start) / 60_000), sent, missed, ...state }));
    }
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
  console.log(`done: ${sent} pings, ${missed} missed, page errors ${JSON.stringify(Object.values(clients).flatMap((c) => c.errors))}`);
} finally {
  await bridge.close();
  await browser.close();
}
