// Can the DM roll without anything being sent to players? Run with the server up.
import { DM, PLAYER } from "./config.mjs";
import { launch, login } from "./lib.mjs";

const browser = await launch();
try {
  const player = await login(browser, PLAYER);
  const dm = await login(browser, DM);
  const before = await player.page.evaluate(() => game.messages.size);
  const rolled = await dm.page.evaluate(async () => {
    const goblin = game.scenes.active.tokens.getName("Visible Goblin").actor;
    const weapon = goblin.items.find((i) => i.system.activities?.some((a) => a.type === "attack"));
    const attack = weapon.system.activities.find((a) => a.type === "attack");
    const [check] = await goblin.rollAbilityCheck({ ability: "str" }, { configure: false }, { create: false });
    const [hit] = await attack.rollAttack({}, { configure: false }, { create: false });
    const [damage] = await attack.rollDamage({}, { configure: false }, { create: false });
    return { check: check.total, attack: hit.total, damage: damage.total };
  });
  await dm.page.waitForTimeout(3000);
  const after = await player.page.evaluate(() => game.messages.size);
  console.log({ rolled, messagesThePlayerHolds: { before, after } });
} finally {
  await browser.close();
}
