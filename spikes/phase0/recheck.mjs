// Tighter versions of three checks, raised in review. Run with the server up, after setup.mjs.
import { DM, PLAYER } from "./config.mjs";
import { launch, login } from "./lib.mjs";

const report = (title, value) => console.log(`\n## ${title}\n${JSON.stringify(value, null, 1)}`);
const browser = await launch();
try {
  const player = await login(browser, PLAYER);
  const dm = await login(browser, DM);
  await player.page.evaluate(() => {
    globalThis.seen = [];
    for (const type of ["ChatMessage", "Item", "Actor", "ActorDelta", "Token"]) {
      for (const verb of ["create", "update"]) {
        Hooks.on(`${verb}${type}`, (document, changes) =>
          seen.push(`${verb}${type} ${document.name ?? ""} ${verb === "update" ? JSON.stringify(changes.flags?.dnd5e ?? {}) : ""}`));
      }
    }
  });

  // A fresh monster for each case, so that no earlier roll has already stored anything on its weapon.
  for (const mode of ["posted (control)", "create: false", "plain Roll from the formula"]) {
    const tokenId = await dm.page.evaluate(async () => {
      const pack = game.packs.get("dnd5e.monsters");
      const entry = (await pack.getIndex()).find((e) => e.name === "Goblin");
      const actor = await game.actors.importFromCompendium(pack, entry._id, { ownership: { default: 0 } });
      const data = (await actor.getTokenDocument({ x: 1200, y: 800, hidden: true, name: "Recheck" })).toObject();
      const [token] = await game.scenes.active.createEmbeddedDocuments("Token", [data]);
      return token.id;
    });
    await dm.page.waitForTimeout(2000);
    await player.page.evaluate(() => (seen.length = 0));
    await dm.page.evaluate(async ({ tokenId, mode }) => {
      const actor = game.scenes.active.tokens.get(tokenId).actor;
      const weapon = actor.items.find((i) => i.name === "Scimitar");
      const attack = weapon.system.activities.find((a) => a.type === "attack");
      if (mode.startsWith("plain")) {
        await new Roll("1d20 + 4").evaluate();
        await new Roll("1d6 + 2").evaluate();
        return;
      }
      const message = mode === "create: false" ? { create: false } : {};
      await attack.rollAttack({}, { configure: false }, message);
      await attack.rollDamage({}, { configure: false }, message);
    }, { tokenId, mode });
    await dm.page.waitForTimeout(3000);
    report(`attack and damage, ${mode}: events the Player received`, await player.page.evaluate(() => seen));
  }

  const dmTotal = await dm.page.evaluate(async () => {
    const message = await new Roll("1d20 + 100").toMessage({ flavor: "recheck-blind" }, { rollMode: "blindroll" });
    return message.rolls[0].total;
  });
  await player.page.waitForFunction(() => game.messages.contents.some((m) => m.flavor === "recheck-blind"));
  report("blind roll total", {
    dm: dmTotal,
    player: await player.page.evaluate(() => game.messages.contents.find((m) => m.flavor === "recheck-blind").rolls[0]?.total ?? null),
  });
  await player.context.close();
  await dm.context.close();

  const off = await login(browser, DM, { noCanvas: true });
  for (const [type, data] of [["Wall", { c: [0, 0, 100, 100] }], ["AmbientLight", { x: 100, y: 100 }]]) {
    const result = await off.page.evaluate(async ({ type, data }) => {
      const scene = game.scenes.active;
      const [created] = await scene.createEmbeddedDocuments(type, [data]);
      let error = null;
      try { await scene.deleteEmbeddedDocuments(type, [created.id]); } catch (e) { error = e.message; }
      return { id: created.id, error };
    }, { type, data });
    await off.page.reload();
    await off.page.waitForFunction(() => globalThis.game?.ready === true);
    result.onServerAfterReload = await off.page.evaluate(
      ({ type, id }) => game.scenes.active.getEmbeddedCollection(type).has(id), { type, id: result.id });
    report(`delete ${type}, canvas disabled`, result);
  }
} finally {
  await browser.close();
}
