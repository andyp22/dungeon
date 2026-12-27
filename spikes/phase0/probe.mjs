// The phase 0 questions, answered against the running spike world. Run setup.mjs first.
import { execFileSync } from "node:child_process";
import { DM, ID, PLAYER } from "./config.mjs";
import { bridgeServer, launch, login } from "./lib.mjs";

const report = (title, value) => console.log(`\n## ${title}\n${JSON.stringify(value, null, 1)}`);

/** Working set of every headless Chromium process started from this folder. */
function browserMemoryMB() {
  const command = "(Get-Process chrome* -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*spikes\\phase0\\node_modules*' } | Measure-Object WorkingSet64 -Sum).Sum";
  return Math.round(Number(execFileSync("powershell", ["-NoProfile", "-Command", command]).toString()) / 2 ** 20);
}

/** Rolls, damage, conditions, movement, combat and deletion, all from code, in the DM client. */
async function mechanics() {
  const out = {};
  const step = async (name, fn) => {
    try { out[name] = await fn(); } catch (error) { out[name] = `FAILED: ${error.message}`; }
  };
  const scene = game.scenes.active;
  const hero = game.actors.find((a) => a.type === "character");
  const token = scene.tokens.getName("Visible Goblin");
  const goblin = token.actor;
  const noDialog = { configure: false };
  const total = (rolls) => ({ formula: rolls[0].formula, total: rolls[0].total });
  await goblin.update({ "system.attributes.hp.value": 7, "system.traits.dr.value": [] });

  await step("skill", async () => total(await hero.rollSkill({ skill: "prc" }, noDialog)));
  await step("abilityCheck", async () => total(await hero.rollAbilityCheck({ ability: "str" }, noDialog)));
  await step("savingThrow", async () => total(await hero.rollSavingThrow({ ability: "dex" }, noDialog)));
  await step("advantage", async () => total(await hero.rollSkill({ skill: "prc", advantage: true }, noDialog)));
  const weapon = goblin.items.find((i) => i.system.activities?.some((a) => a.type === "attack"));
  const attack = weapon.system.activities.find((a) => a.type === "attack");
  await step("attack", async () => ({ item: weapon.name, ...total(await attack.rollAttack({}, noDialog)) }));
  await step("damageRoll", async () => total(await attack.rollDamage({}, noDialog)));
  await step("useItem", async () => {
    const before = game.messages.size;
    await attack.use({}, noDialog, {});
    return { chatCards: game.messages.size - before };
  });
  await step("applyDamage", async () => {
    await goblin.applyDamage([{ value: 3, type: "slashing" }]);
    const once = goblin.system.attributes.hp.value;
    await goblin.applyDamage([{ value: 3, type: "slashing" }]);
    return { from: 7, afterOne: once, sameCallAgain: goblin.system.attributes.hp.value, baseActorHp: token.baseActor.system.attributes.hp.value };
  });
  await step("resistance", async () => {
    await goblin.update({ "system.attributes.hp.value": 7, "system.traits.dr.value": ["fire"] });
    await goblin.applyDamage([{ value: 4, type: "fire" }]);
    return { dealt: 4, hpLost: 7 - goblin.system.attributes.hp.value };
  });
  await step("condition", async () => {
    await goblin.toggleStatusEffect("prone", { active: true });
    await goblin.toggleStatusEffect("prone", { active: true });
    const count = goblin.effects.filter((e) => e.statuses.has("prone")).length;
    await goblin.toggleStatusEffect("prone", { active: false });
    return { effectsAfterTwoApplies: count, afterRemove: goblin.statuses.has("prone") };
  });
  await step("moveToken", async () => {
    await token.update({ x: 700, y: 300 });
    const moved = [token.x, token.y];
    await token.update({ x: 600, y: 200 });
    return moved;
  });
  await step("combat", async () => {
    const combat = await Combat.create({ scene: scene.id, active: true });
    await combat.createEmbeddedDocuments("Combatant", [hero, goblin].map((actor) => {
      const t = scene.tokens.find((d) => d.actor?.id === actor.id && !d.hidden);
      return { tokenId: t.id, sceneId: scene.id, actorId: t.actorId };
    }));
    await combat.rollAll();
    await combat.startCombat();
    await combat.nextTurn();
    const result = { initiatives: combat.turns.map((c) => c.initiative), round: combat.round, turn: combat.turn };
    await combat.delete();
    return result;
  });
  for (const [type, data] of [
    ["Token", { ...token.toObject(), _id: undefined, x: 1400 }],
    ["Wall", { c: [0, 0, 100, 100] }],
    ["AmbientLight", { x: 100, y: 100 }],
  ]) {
    await step(`delete ${type}`, async () => {
      const collection = () => scene.getEmbeddedCollection(type).size;
      const before = collection();
      const [created] = await scene.createEmbeddedDocuments(type, [data]);
      await scene.deleteEmbeddedDocuments(type, [created.id]);
      return collection() === before ? "ok" : "still there";
    });
  }
  return out;
}

const browser = await launch();
const bridge = bridgeServer();
try {
  for (const noCanvas of [true, false]) {
    const dm = await login(browser, DM, { noCanvas, bridge: true });
    const hello = await bridge.waitFor((m) => m.type === "hello");
    bridge.send({ type: "ping", n: 1 });
    await bridge.waitFor((m) => m.type === "pong" && m.n === 1);
    if (!noCanvas) await dm.page.waitForFunction(() => canvas.ready, null, { timeout: 60_000 });
    await dm.page.waitForTimeout(5000);
    report(`DM client, canvas ${noCanvas ? "disabled" : "enabled"}`, {
      origin: hello.origin,
      ...await dm.page.evaluate(() => {
        const gl = canvas?.app?.renderer?.gl;
        const info = gl?.getExtension("WEBGL_debug_renderer_info");
        return {
          canvasReady: canvas?.ready ?? false,
          renderer: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null,
          jsHeapMB: Math.round(performance.memory.usedJSHeapSize / 2 ** 20),
        };
      }),
      browserMemoryMB: browserMemoryMB(),
    });
    dm.errors.length = 0;
    report("mechanics", await dm.page.evaluate(mechanics));
    await dm.page.waitForTimeout(1000);
    report("page errors during mechanics", dm.errors);
    bridge.received.length = 0;
    await dm.context.close();
  }

  const dm = await login(browser, DM, { noCanvas: true, bridge: true });
  await bridge.waitFor((m) => m.type === "hello");
  bridge.received.length = 0;
  bridge.drop();
  const dropped = Date.now();
  await bridge.waitFor((m) => m.type === "hello");
  report("reconnect after the service drops the socket", { ms: Date.now() - dropped });

  const player = await login(browser, PLAYER);
  await dm.page.evaluate(async (ID) => {
    const actor = game.actors.find((a) => a.type === "character");
    await ChatMessage.create({ content: "Make a Perception check.", flags: { [ID]: { request: { id: "req-1", actorId: actor.id, skill: "prc" } } } });
  }, ID);
  await player.page.locator('[data-spike-roll="req-1"]').first().click();
  report("roll request: player's click, as received by the service", await bridge.waitFor((m) => m.type === "roll-result"));

  await player.page.evaluate((name) => ui.chat.processMessage(`/w [${name}] I check the door quietly`), DM.name);
  await dm.page.waitForFunction(() => game.messages.contents.some((m) => m.content.includes("check the door")));
  report("player whisper, as seen by the DM", await dm.page.evaluate(() => {
    const m = game.messages.contents.find((x) => x.content.includes("check the door"));
    return { author: m.author.name, whisperTo: m.whisper.map((id) => game.users.get(id).name) };
  }));

  report("what the Player client holds", await player.page.evaluate(async (ID) => {
    const dump = (collection) => JSON.stringify(collection.map((d) => d.toObject()));
    const places = {
      actors: dump(game.actors), scenes: dump(game.scenes), journal: dump(game.journal), messages: dump(game.messages),
      items: dump(game.items), folders: dump(game.folders), macros: dump(game.macros), tables: dump(game.tables),
      playlists: dump(game.playlists), combats: dump(game.combats),
      worldSettings: JSON.stringify([...game.settings.storage.get("world")].map((s) => s.toObject())),
    };
    const pack = game.packs.get("world.spike-private");
    try {
      places.privateCompendium = JSON.stringify((await pack.getDocuments()).map((d) => d.toObject()));
    } catch (error) {
      places.privateCompendium = `refused: ${error.message}`;
    }
    const markers = ["monster-biography", "hidden-token", "inactive-scene-name", "inactive-scene-token", "unowned-journal",
      "html-secret-block", "hidden-page", "dm-whisper", "blind-roll", "world-setting", "actor-flag", "unowned-item",
      "folder-name", "macro", "table-result", "playlist", "hidden-combatant", "private-compendium"];
    const found = Object.fromEntries(markers.map((marker) => [marker,
      Object.keys(places).filter((place) => places[place].includes(`SECRET-${marker}`)).join(", ") || "not sent"]));
    const goblin = game.actors.getName("Goblin");
    return {
      markers: found,
      blindRollTotalVisible: dump(game.messages).includes("7777"),
      unownedMonster: { hp: goblin?.system.attributes.hp.max, ac: goblin?.system.attributes.ac.value, items: goblin?.items.size },
      privateCompendium: places.privateCompendium.slice(0, 120),
      bridgeSetting: game.settings.get(ID, "bridge"),
    };
  }, ID));
  report("Player page errors", player.errors);
} finally {
  await bridge.close();
  await browser.close();
}
