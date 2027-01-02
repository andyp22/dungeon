import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { endCombat, nextTurn, passDefeated, readFight, startCombat } from './combat';
import { findCreature, readScene } from './creatures';
import { addToken, makeActor, makeScene, stubWorld } from './fake-world';
import { Rejection } from './rejection';

let world: ReturnType<typeof stubWorld>;
let hero: ReturnType<typeof makeActor>;
let goblins: FoundryToken[];
let ids: string[];
beforeEach(() => {
  hero = makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true });
  const goblin = makeActor();
  const cave = makeScene();
  world = stubWorld({ actors: [hero, goblin], scenes: [cave] });
  addToken(cave as unknown as FoundryScene, { actorId: hero.id, actorLink: true });
  goblins = [1, 2].map((n) => addToken(cave as unknown as FoundryScene, { actorId: goblin.id, name: `Goblin ${n}` }));
  ids = goblins.map(({ id }) => `${cave.id}.${id}`);
});
afterEach(() => vi.unstubAllGlobals());

const begin = (id = 'c1') => startCombat(id, { fighters: [{ creatureId: hero.id, initiative: 20 }, ...ids.map((creatureId, i) => ({ creatureId, initiative: 10 - i }))], surprised: [] });
const now = () => {
  const fight = readFight();
  return [fight?.round, fight?.order.find(({ combatant }) => combatant === fight.turn)?.name];
};
const end = (command?: { round: number; combatant: string }) => {
  const fight = readFight();
  if (!fight?.turn) throw new Error('no fight');
  return nextTurn({ fightId: fight.id, round: fight.round, combatant: fight.turn, ...command });
};

it('starts with everyone in order, and rolls for those without initiative, unseen', async () => {
  const { fight } = await startCombat('c1', { fighters: [{ creatureId: hero.id, initiative: 5 }, { creatureId: ids[0] ?? '' }], surprised: [] });
  expect(fight).toMatchObject({ round: 1, order: [{ name: 'Goblin 1', initiative: 12, kind: 'other' }, { creature: hero.id, initiative: 5, kind: 'player', canAct: true }] });
  expect(fight.turn).toBe(fight.order[0]?.combatant);
  expect(readFight()).toEqual(fight);
});

it('starts once, even if it was interrupted after the fight was made', async () => {
  await begin();
  const [combat] = world.combats;
  Object.assign(combat ?? {}, { round: 0, turn: null });
  expect(readFight()).toBeNull();
  await begin();
  expect(world.combats).toHaveLength(1);
  expect(now()).toEqual([1, 'Tordek']);
  await expect(begin('another')).rejects.toThrow(Rejection);
});

it('starts while a map that is only to look at is shown, but not with anyone who stands on it', async () => {
  const goblin = makeActor({ flags: { 'claude-dungeon-master': { spawn: 's1' } } });
  const picture = makeScene({ flags: { 'claude-dungeon-master': { picture: true } } });
  const fighters = [{ creatureId: hero.id, initiative: 12 }, { creatureId: goblin.id, initiative: 9 }];
  world = stubWorld({ actors: [hero, goblin], scenes: [picture] });
  expect((await startCombat('c1', { fighters, surprised: [] })).fight.order.map(({ creature }) => creature)).toEqual([hero.id, goblin.id]);
  expect(world.create.combat.mock.calls[0]?.[0]).toMatchObject({ scene: null });

  world = stubWorld({ actors: [hero, goblin], scenes: [picture] });
  addToken(picture as unknown as FoundryScene, { actorId: hero.id, actorLink: true });
  await expect(startCombat('c1', { fighters: fighters.slice(0, 1), surprised: [] })).rejects.toThrow(/only to look at/);
  expect(world.combats).toHaveLength(0);
});

it('goes from one to the next, and into the next round', async () => {
  await begin();
  await end();
  expect(now()).toEqual([1, 'Goblin 1']);
  await end();
  expect(await end()).toMatchObject({ moved: true, fight: { round: 2 } });
  expect(now()).toEqual([2, 'Tordek']);
});

it('passes over the dead', async () => {
  await begin();
  goblins[0]?.actor?.statuses.add('dead');
  await end();
  expect(now()).toEqual([1, 'Goblin 2']);
});

it('does not move on twice: only the turn that was meant is ended', async () => {
  const { fight } = await begin();
  const first = { fightId: fight.id, round: 1, combatant: fight.turn ?? '' };
  await nextTurn(first);
  expect(await nextTurn(first)).toMatchObject({ moved: false, fight: { round: 1 } });
  expect(now()).toEqual([1, 'Goblin 1']);
});

it('leaves a dead fighter whose turn a player moved on to', async () => {
  await begin();
  goblins[0]?.actor?.statuses.add('dead');
  const [combat] = world.combats;
  Object.assign(combat ?? {}, { turn: 1 });
  await passDefeated();
  expect(now()).toEqual([1, 'Goblin 2']);
  await passDefeated();
  expect(now()).toEqual([1, 'Goblin 2']);
});

it('those who are surprised cannot act in the first round', async () => {
  const { fight } = await startCombat('c1', { fighters: [{ creatureId: hero.id, initiative: 5 }, { creatureId: ids[0] ?? '', initiative: 9 }], surprised: [hero.id] });
  expect(fight.order.map(({ canAct }) => canAct)).toEqual([true, false]);
  await end();
  await end();
  expect(readFight()?.order.map(({ canAct }) => canAct)).toEqual([true, true]);
});

it('ends, and can be told to end again', async () => {
  const { fight } = await begin();
  expect(await endCombat({ fightId: fight.id })).toEqual({ found: true });
  expect(readFight()).toBeNull();
  expect(await endCombat({ fightId: fight.id })).toEqual({ found: false });
  expect(await nextTurn({ fightId: fight.id, round: 1, combatant: fight.turn ?? '' })).toEqual({ moved: false, fight: null });
});

// The same one has the turn again a round later, so the round is part of what is meant.
it('does not end the turn of the same fighter in the next round', async () => {
  const { fight } = await startCombat('c1', { fighters: [{ creatureId: hero.id, initiative: 5 }], surprised: [] });
  const first = { fightId: fight.id, round: 1, combatant: fight.turn ?? '' };
  expect(await nextTurn(first)).toMatchObject({ moved: true, fight: { round: 2, turn: fight.turn } });
  expect(await nextTurn(first)).toMatchObject({ moved: false, fight: { round: 2 } });
  expect(now()).toEqual([2, 'Tordek']);
});

it.each(['the DM', 'somebody else'])('lets go of those who were on no map when %s ends it', async (who) => {
  const ogre = makeActor({ name: 'Ogre', flags: { 'claude-dungeon-master': { spawn: 'c0' } } });
  const troll = makeActor({ name: 'Troll', flags: { 'claude-dungeon-master': { spawn: 'c0' } } });
  world = stubWorld({ actors: [hero, ogre, troll] });
  const names = () => readScene().creatures.map(({ name }) => name);
  expect(names()).toEqual(['Tordek', 'Ogre', 'Troll']);
  const { fight } = await startCombat('c1', { fighters: [{ creatureId: hero.id, initiative: 5 }, { creatureId: ogre.id, initiative: 9 }], surprised: [] });
  expect(names()).toEqual(['Tordek', 'Ogre', 'Troll']);
  if (who === 'the DM') await endCombat({ fightId: fight.id });
  else world.combats.splice(0);
  // The troll has yet to come in.
  expect(names()).toEqual(['Tordek', 'Troll']);
  expect(() => findCreature(ogre.id)).toThrow(Rejection);
  expect(findCreature(hero.id).name).toBe('Tordek');
});

it('works with fighters who are on no map', async () => {
  const ogre = makeActor({ name: 'Ogre', flags: { 'claude-dungeon-master': { spawn: 'c0' } } });
  world = stubWorld({ actors: [hero, ogre] });
  const { fight } = await startCombat('c1', { fighters: [{ creatureId: hero.id, initiative: 5 }, { creatureId: ogre.id, initiative: 9 }], surprised: [] });
  expect(fight.order).toMatchObject([{ creature: ogre.id }, { creature: hero.id }]);
});
