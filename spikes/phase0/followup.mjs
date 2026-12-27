// Checks that the surprising results in probe.mjs are real and not artefacts of the probe.
import { DM, PLAYER } from "./config.mjs";
import { launch, login } from "./lib.mjs";

const report = (title, value) => console.log(`\n## ${title}\n${JSON.stringify(value, null, 1)}`);
const browser = await launch();
try {
  const player = await login(browser, PLAYER);
  report("permissions the Player officially has", await player.page.evaluate(() => {
    const pack = game.packs.get("world.spike-private");
    const journal = game.journal.getName("Hidden plot");
    const whisper = game.messages.contents.find((m) => m.content.includes("SECRET-dm-whisper"));
    return {
      privatePackVisible: pack.visible,
      privatePackObserver: pack.testUserPermission(game.user, "OBSERVER"),
      hiddenJournalVisible: journal.visible,
      dmWhisperVisible: whisper.visible,
    };
  }));
  await player.context.close();

  for (const noCanvas of [true, false]) {
    const dm = await login(browser, DM, { noCanvas });
    if (!noCanvas) await dm.page.waitForFunction(() => canvas.ready);
    const first = await dm.page.evaluate(async () => {
      const scene = game.scenes.active;
      const [token] = await scene.createEmbeddedDocuments("Token", [{ name: "Temp", x: 1500, y: 500 }]);
      await token.update({ x: 1600, y: 600 });
      const immediately = { x: token.x, source: token._source.x };
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const later = { x: token.x, source: token._source.x };
      let error = null;
      try { await scene.deleteEmbeddedDocuments("Token", [token.id]); } catch (e) { error = e.message; }
      return { id: token.id, immediately, later, deleteError: error, inClientAfterDelete: scene.tokens.has(token.id) };
    });
    await dm.page.reload();
    await dm.page.waitForFunction(() => globalThis.game?.ready === true);
    first.onServerAfterReload = await dm.page.evaluate((id) => game.scenes.active.tokens.has(id), first.id);
    report(`move and delete, canvas ${noCanvas ? "disabled" : "enabled"}`, first);
    await dm.context.close();
  }
} finally {
  await browser.close();
}
