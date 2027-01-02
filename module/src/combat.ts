import { type CommandArgs, type CommandData, MODULE_ID } from '@dungeon/shared';
import { activeScene, findCreature, flagOf, forPlay, isOwnToken, readFight, startedCombat } from './creatures';
import { Rejection } from './rejection';

export { readFight };

/** Starts the fight, or goes on with the one an interrupted run of the same command made. */
export async function startCombat(id: string, { fighters, surprised }: CommandArgs<'start_combat'>): Promise<CommandData<'start_combat'>> {
  let combat = [...game.combats].find((candidate) => flagOf(candidate, 'fight') === id);
  if (!combat) {
    if (startedCombat()) throw new Rejection('A fight is under way already');
    const found = fighters.map(({ creatureId, initiative }) => ({ ...findCreature(creatureId), initiative }));
    // Those without a token fight without a map, whatever is shown.
    if (found.some(({ token }) => token)) forPlay(activeScene());
    const combatants = [];
    for (const { name, actor, token, initiative } of found) {
      // Not through the combat tracker, which would show what the monsters roll.
      const rolled = initiative ?? (await actor.getInitiativeRoll()?.evaluate({ allowInteractive: false }))?.total ?? 0;
      combatants.push({ actorId: actor.id, ...(token && { tokenId: token.id, sceneId: token.parent.id }), name, initiative: rolled });
    }
    for (const { token } of found) if (token?.hidden) await token.update({ hidden: false });
    const scene = found.some(({ token }) => token) ? activeScene() : null;
    combat = await Combat.implementation.create({ scene: scene?.id ?? null, active: true, combatants, flags: { [MODULE_ID]: { fight: id, surprised } } });
    if (!combat) throw new Error('Foundry did not make the fight');
  }
  // So that the DM can remove them after it, whoever ends the fight.
  const fought = { [`flags.${MODULE_ID}.fought`]: true };
  for (const { token, actor } of combat.turns) {
    if (token) {
      if (isOwnToken(token) && flagOf(token, 'fought') !== true) await token.update(fought);
    } else if (actor && flagOf(actor, 'spawn') !== undefined) await actor.update(fought);
  }
  if (!combat.started) await combat.startCombat();
  const fight = readFight();
  if (!fight) throw new Error('The fight did not start');
  return { fight };
}

/** Goes on to the next one who is not defeated, in one change, as `Combat#nextTurn` of 13.351 does it. */
async function advance(combat: FoundryCombat) {
  const { turns, round, turn } = combat;
  const from = turn ?? -1;
  const alive = turns.map((combatant, index) => (combatant.isDefeated ? -1 : index)).filter((index) => index >= 0);
  const later = alive.find((index) => index > from) ?? (alive.length || from + 1 >= turns.length ? undefined : from + 1);
  const next = later === undefined ? { round: round + 1, turn: alive[0] ?? 0 } : { round, turn: later };
  const options = { direction: 1 as const, worldTime: { delta: combat.getTimeDelta(round, turn, next.round, next.turn) } };
  Hooks.callAll(later === undefined ? 'combatRound' : 'combatTurn', combat, next, options);
  await combat.update(next, options);
}

/** Ends one turn, and only if it is still under way. So it can be told again, whoever moved on. */
export async function nextTurn({ fightId, round, combatant }: CommandArgs<'next_turn'>): Promise<CommandData<'next_turn'>> {
  const combat = startedCombat();
  if (combat?.id !== fightId || combat.round !== round || combat.combatant?.id !== combatant) return { moved: false, fight: readFight() };
  await advance(combat);
  return { moved: true, fight: readFight() };
}

/** A player's own End Turn button can land on a dead monster. Only in fights the DM started. */
export async function passDefeated(): Promise<void> {
  const combat = startedCombat();
  if (!combat?.combatant?.isDefeated || flagOf(combat, 'fight') === undefined || combat.turns.every(({ isDefeated }) => isDefeated)) return;
  await advance(combat);
}

/** `Combat#endCombat` would ask in a window. */
export async function endCombat({ fightId }: CommandArgs<'end_combat'>): Promise<CommandData<'end_combat'>> {
  const combat = [...game.combats].find(({ id }) => id === fightId);
  await combat?.delete();
  return { found: !!combat };
}
