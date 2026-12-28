import { type CommandArgs, type CommandData, LIMITS, MODULE_ID } from '@dungeon/shared';
import { flagOf, inParty, isOwnActor, isOwnToken, named, startedCombat, tokenCreatureId } from './creatures';
import { Rejection } from './rejection';

/** Neither of the party nor given to a player. */
const isMonster = (actor: FoundryActor) => !inParty(actor) && !actor.hasPlayerOwner && flagOf(actor, 'companion') === undefined;

const allTokens = () => [...game.scenes].flatMap((scene) => [...scene.tokens]);

/** The tokens and the actors without one that the DM made and that have been in a fight or are dead, unless it has kept them since. */
function leftFromFights() {
  const fought = (document: { flags?: FoundryFlags }) => flagOf(document, 'fought') === true;
  const dead = (actor: FoundryActor | null | undefined) => !!actor?.statuses.has('dead');
  // One who was kept has the flag set to false.
  const over = (token: FoundryToken) => fought(token) || (flagOf(token, 'fought') === undefined && dead(token.actor));
  const tokens = allTokens().filter((token) => isOwnToken(token) && over(token) && (!token.actor || isMonster(token.actor)));
  const used = new Set(allTokens().map(({ actorId }) => actorId));
  const actors = [...game.actors].filter((actor) => isOwnActor(actor) && (fought(actor) || (flagOf(actor, 'fought') === undefined && flagOf(actor, 'spawn') !== undefined && dead(actor))) && isMonster(actor) && !used.has(actor.id));
  return [
    ...tokens.map((token) => ({ id: tokenCreatureId(token), name: named(token.name), document: token, remove: () => token.parent.deleteEmbeddedDocuments('Token', [token.id]) })),
    ...actors.map((actor) => ({ id: actor.id, name: named(actor.name), document: actor, remove: () => actor.delete() })),
  ];
}

/**
 * Clears up after a fight: takes away the monsters that the DM made, and in the end the actors they
 * were copies of. What the user made or copied, and whoever is of the party, is never touched. It goes
 * by what is there, so it can be run again after it was cut off.
 */
export async function removeMonsters({ keep }: CommandArgs<'remove_monsters'>): Promise<CommandData<'remove_monsters'>> {
  if (startedCombat()) throw new Rejection('The fight is still under way. End it first');
  const left = leftFromFights();
  const same = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase();
  const isKept = ({ id, name }: { id: string; name: string }) => keep.some((wanted) => wanted === id || same(wanted, name));
  // One who was kept before is no longer among them.
  const known = [...left, ...allTokens().map((token) => ({ id: tokenCreatureId(token), name: named(token.name) })), ...[...game.actors].map(({ id, name }) => ({ id, name: named(name) }))];
  const unknown = keep.find((wanted) => !known.some(({ id, name }) => wanted === id || same(wanted, name)));
  if (unknown !== undefined) throw new Rejection(`There is nobody called ${unknown}. Left from the fight: ${left.map(({ name }) => name).join(', ') || 'none'}`);

  const [kept, gone] = [left.filter(isKept), left.filter((one) => !isKept(one))];
  // Until they fight again.
  for (const { document } of kept) await document.update({ [`flags.${MODULE_ID}.fought`]: false });
  for (const { remove } of gone) await remove();
  const used = new Set(allTokens().map(({ actorId }) => actorId));
  for (const actor of [...game.actors]) if (isOwnActor(actor) && flagOf(actor, 'kindOf') !== undefined && isMonster(actor) && !used.has(actor.id)) await actor.delete();
  const names = (list: { name: string }[]) => list.slice(0, LIMITS.creatures).map(({ name }) => name).sort();
  return { removed: names(gone), kept: names(kept) };
}
