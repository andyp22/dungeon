// Prepares the disposable world: users, module, 2014 rules, then content with a marked secret in each hiding place.
import { DM, ID, PLAYER } from "./config.mjs";
import { launch, login, ready } from "./lib.mjs";

const browser = await launch();
try {
  const first = await login(browser, { name: "Gamemaster", password: "" }, { noCanvas: true }).catch(() => null);
  if (first) {
    await first.page.evaluate(async ({ ID, DM, PLAYER }) => {
      if (game.world.id !== ID) throw new Error("refusing: not the spike world");
      for (const [user, role] of [[DM, 4], [PLAYER, 1]]) {
        if (!game.users.getName(user.name)) await User.create({ name: user.name, password: user.password, role });
      }
      await game.settings.set("core", "moduleConfiguration", { [ID]: true });
      await game.settings.set("dnd5e", "rulesVersion", "legacy");
    }, { ID, DM, PLAYER });
    await first.context.close();
  }

  const dm = await login(browser, DM, { noCanvas: true });
  await dm.page.reload();
  await ready(dm.page);
  const summary = await dm.page.evaluate(async ({ ID, PLAYER }) => {
    if (game.world.id !== ID) throw new Error("refusing: not the spike world");
    const player = game.users.getName(PLAYER.name);
    for (const collection of [game.combats, game.messages, game.scenes, game.actors, game.journal,
      game.items, game.tables, game.macros, game.playlists, game.folders]) {
      const ids = collection.map((document) => document.id);
      if (ids.length) await collection.documentClass.deleteDocuments(ids);
    }

    const fromPack = async (packName, name, extra) => {
      const pack = game.packs.get(packName);
      const entry = (await pack.getIndex()).find((e) => e.name.startsWith(name));
      if (!entry) throw new Error(`${name} not in ${packName}`);
      return game.actors.importFromCompendium(pack, entry._id, extra);
    };
    const heroes = [...await game.packs.get("dnd5e.heroes").getIndex()];
    const hero = await fromPack("dnd5e.heroes", heroes[0].name, { ownership: { default: 0, [player.id]: 3 } });
    const goblin = await fromPack("dnd5e.monsters", "Goblin", { ownership: { default: 0 } });
    await goblin.update({ "system.details.biography.value": "SECRET-monster-biography" });

    const tokenOf = async (actor, extra) => (await actor.getTokenDocument(extra)).toObject();
    const active = await Scene.create({ name: "Spike Hall", width: 2000, height: 1500, active: true });
    await active.createEmbeddedDocuments("Token", [
      await tokenOf(hero, { x: 200, y: 200, actorLink: true }),
      await tokenOf(goblin, { x: 600, y: 200, name: "Visible Goblin" }),
      await tokenOf(goblin, { x: 1000, y: 200, hidden: true, name: "SECRET-hidden-token" }),
    ]);
    const other = await Scene.create({ name: "SECRET-inactive-scene-name", width: 1000, height: 1000 });
    await other.createEmbeddedDocuments("Token", [await tokenOf(goblin, { x: 100, y: 100, name: "SECRET-inactive-scene-token" })]);

    const page = (name, content, ownership) => ({ name, type: "text", text: { content, format: 1 }, ...(ownership && { ownership }) });
    await JournalEntry.create({ name: "Hidden plot", ownership: { default: 0 }, pages: [page("p", "SECRET-unowned-journal")] });
    await JournalEntry.create({
      name: "Revealed notes",
      ownership: { default: 2 },
      pages: [
        page("public", "PUBLIC-marker <section class=\"secret\"><p>SECRET-html-secret-block</p></section>"),
        page("hidden", "SECRET-hidden-page", { default: 0 }),
      ],
    });

    const gm = [game.user.id];
    await ChatMessage.create({ content: "SECRET-dm-whisper", whisper: gm });
    await new Roll("1d20 + 7777").toMessage({ flavor: "SECRET-blind-roll" }, { rollMode: "blindroll" });
    await game.settings.set(ID, "worldNote", "SECRET-world-setting");
    await goblin.setFlag(ID, "agenda", "SECRET-actor-flag");
    await Item.create({ name: "SECRET-unowned-item", type: "loot" });
    await Folder.create({ name: "SECRET-folder-name", type: "JournalEntry" });
    await Macro.create({ name: "SECRET-macro", type: "script", command: "" });
    await RollTable.create({ name: "Table", results: [{ type: "text", description: "SECRET-table-result", range: [1, 1] }] });
    await Playlist.create({ name: "SECRET-playlist" });
    const combat = await Combat.create({ scene: active.id });
    await combat.createEmbeddedDocuments("Combatant", [{ name: "SECRET-hidden-combatant", hidden: true }]);

    let pack = game.packs.get("world.spike-private");
    pack ??= await foundry.documents.collections.CompendiumCollection.createCompendium(
      { type: "JournalEntry", label: "Spike Private", name: "spike-private" });
    await pack.configure({ ownership: { PLAYER: "NONE", ASSISTANT: "OWNER" } });
    const old = await pack.getDocuments();
    if (old.length) await JournalEntry.deleteDocuments(old.map((d) => d.id), { pack: pack.collection });
    await JournalEntry.create({ name: "Packed", pages: [page("p", "SECRET-private-compendium")] }, { pack: pack.collection });

    return {
      foundry: game.version,
      dnd5e: game.system.version,
      rulesVersion: game.settings.get("dnd5e", "rulesVersion"),
      hero: hero.name,
      modules: game.modules.filter((m) => m.active).map((m) => m.id),
    };
  }, { ID, PLAYER });
  console.log(summary);
  console.log("DM page errors:", dm.errors);
} finally {
  await browser.close();
}
