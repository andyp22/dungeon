import { MODULE_ID } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeMonsters } from './cleanup';
import { endCombat, startCombat } from './combat';
import { findCreature, readScene } from './creatures';
import { addToken, companionFlags, compendiumDocument, makeActor, makeScene, stubWorld } from './fake-world';
import { Rejection } from './rejection';
import { createCompanion, spawn } from './scenes';

const GOBLIN = compendiumDocument('Goblin', { type: 'npc' });
const OGRE = compendiumDocument('Ogre', { type: 'npc' });
const from = (document: typeof GOBLIN) => ({ entry: () => Promise.resolve({ document, entry: document.uuid }) });

let cave: FoundryScene;
let hero: ReturnType<typeof makeActor>;
let wolf: ReturnType<typeof makeActor>;
beforeEach(() => {
  hero = makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true });
  wolf = makeActor({ name: 'Wolf' });
  const scene = makeScene();
  stubWorld({ actors: [hero, makeActor({ name: 'Mira', flags: companionFlags }), wolf], scenes: [scene] });
  cave = scene as unknown as FoundryScene;
});
afterEach(() => vi.unstubAllGlobals());

let count = 0;
const bring = (document = GOBLIN, args: object = {}) =>
  spawn(`c${++count}`, { entry: document.uuid, count: 1, disposition: 'hostile', onMap: true, ...args }, from(document)).then(({ creatures }) => creatures);
const fight = async (...ids: string[]) => {
  const { fight: { id } } = await startCombat(`f${++count}`, { fighters: ids.map((creatureId) => ({ creatureId })), surprised: [] });
  return () => endCombat({ fightId: id });
};
const tokens = () => [...cave.tokens].map(({ name }) => name).sort();
const actors = () => [...game.actors].map(({ name }) => name).sort();
const nobodyElse = ['Mira', 'Tordek', 'Wolf'];

describe('after a fight', () => {
  it('takes the monsters off the map and out of the actors, and leaves everyone else', async () => {
    const goblins = await bring(GOBLIN, { count: 2 });
    await spawn('party', { creatureId: hero.id, count: 1, disposition: 'friendly', onMap: true }, from(GOBLIN));
    await createCompanion('pip', { entry: 'e', name: 'Pip' }, from(GOBLIN));
    addToken(cave, { actorId: wolf.id, name: 'Wolf of the user' });
    const end = await fight(hero.id, ...goblins.map(({ id }) => id));
    await end();
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Goblin 1', 'Goblin 2'], kept: [] });
    expect(tokens()).toEqual(['Tordek', 'Wolf of the user']);
    expect(actors()).toEqual(['Mira', 'Pip', 'Tordek', 'Wolf']);
    // Again, after a crash or by mistake.
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: [], kept: [] });
  });

  it('takes away one that was killed outside a fight', async () => {
    const [goblin, other] = await bring(GOBLIN, { count: 2 });
    await findCreature(goblin?.id ?? '').actor.toggleStatusEffect('dead', { active: true });
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Goblin 1'], kept: [] });
    expect(tokens()).toEqual([other?.name]);
  });

  it('takes away one that was kept before, once it is named', async () => {
    const [goblin, other] = await bring(GOBLIN, { count: 2 });
    await (await fight(goblin?.id ?? '', other?.id ?? ''))();
    await removeMonsters({ keep: [goblin?.id ?? '', other?.id ?? ''] });
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: [], kept: [] });
    expect(await removeMonsters({ keep: [], remove: ['goblin 1'] })).toEqual({ removed: ['Goblin 1'], kept: [] });
    expect(tokens()).toEqual(['Goblin 2']);
    // Again, after a crash: it is gone, and that is no mistake.
    expect(await removeMonsters({ keep: [], remove: ['goblin 1'] })).toEqual({ removed: [], kept: [] });
  });

  it('takes away none that the DM did not make, however it is named', async () => {
    addToken(cave, { actorId: wolf.id, name: 'Wolf of the user' });
    await expect(removeMonsters({ keep: [], remove: ['Wolf of the user'] })).rejects.toThrow(Rejection);
    await expect(removeMonsters({ keep: [], remove: [hero.id] })).rejects.toThrow(Rejection);
    expect(tokens()).toEqual(['Wolf of the user']);
  });

  it('finishes what was cut off after the tokens were gone', async () => {
    const [goblin] = await bring();
    await (await fight(goblin?.id ?? ''))();
    for (const token of [...cave.tokens]) await cave.deleteEmbeddedDocuments('Token', [token.id]);
    await removeMonsters({ keep: [] });
    expect(actors()).toEqual(nobodyElse);
  });

  it('keeps who still matters, by name or id, with the sheet they need, and also after the next fight', async () => {
    const goblins = await bring(GOBLIN, { count: 3 });
    const [first, second, third] = goblins.map(({ id }) => id) as [string, string, string];
    await (await fight(first, second, third))();
    expect(await removeMonsters({ keep: ['goblin 2 ', third] })).toEqual({ removed: ['Goblin 1'], kept: ['Goblin 2', 'Goblin 3'] });
    const [ogre] = await bring(OGRE);
    await (await fight(ogre?.id ?? '', third))();
    // Whoever fights again is asked about again.
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Goblin 3', 'Ogre'], kept: [] });
    expect(tokens()).toEqual(['Goblin 2']);
    expect(actors()).toEqual(['Goblin', ...nobodyElse]);
  });

  it('changes nothing if a name to keep is not known, and says whom there is', async () => {
    const [goblin] = await bring();
    await (await fight(goblin?.id ?? ''))();
    await expect(removeMonsters({ keep: ['Snarl'] })).rejects.toThrow(/Snarl.*Goblin/);
    expect(tokens()).toEqual(['Goblin']);
  });

  it('leaves those the DM brought in who did not fight, but not who came in during it', async () => {
    const [innkeeper] = await bring(OGRE, { name: 'Innkeeper', disposition: 'neutral' });
    const [goblin] = await bring();
    const end = await fight(goblin?.id ?? '');
    await bring();
    await end();
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Goblin', 'Goblin 1'], kept: [] });
    expect([...cave.tokens].map((token) => `${cave.id}.${token.id}`)).toEqual([innkeeper?.id]);
    expect(actors()).toEqual(['Mira', 'Ogre', 'Tordek', 'Wolf']);
  });

  it('waits until the fight is over', async () => {
    const [goblin] = await bring();
    await fight(goblin?.id ?? '');
    await expect(removeMonsters({ keep: [] })).rejects.toThrow(Rejection);
    expect(tokens()).toEqual(['Goblin']);
  });
});

describe('what the user has made', () => {
  it('an actor of theirs stays, though the DM put it on the map to fight', async () => {
    addToken(cave, { actorId: wolf.id, name: 'Wolf' });
    const [own] = [...cave.tokens];
    const [other] = await spawn('w', { creatureId: `${cave.id}.${own?.id}`, count: 1, disposition: 'hostile', onMap: true }, from(GOBLIN)).then(({ creatures }) => creatures);
    await (await fight(`${cave.id}.${own?.id}`, other?.id ?? ''))();
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Wolf 1'], kept: [] });
    expect([...cave.tokens]).toEqual([own]);
    expect(actors()).toEqual(nobodyElse);
  });

  it('a copy of a monster stays, with the flags it has from the original, and so does the sheet it needs', async () => {
    const [goblin] = await bring();
    await (await fight(goblin?.id ?? ''))();
    const [made] = [...cave.tokens];
    const sheet = [...game.actors].find(({ name }) => name === 'Goblin');
    addToken(cave, { actorId: made?.actorId, name: 'Copied token', flags: structuredClone(made?.flags) });
    const copy = makeActor({ name: 'Copied sheet', flags: structuredClone(sheet?.flags) });
    (game.actors as unknown as Map<string, unknown>).set(copy.id, copy);
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Goblin'], kept: [] });
    expect(tokens()).toEqual(['Copied token']);
    expect(actors()).toEqual(['Copied sheet', 'Goblin', ...nobodyElse]);
  });

  it('a token of theirs keeps a monster of the DM in the actors', async () => {
    const [goblin] = await bring();
    await (await fight(goblin?.id ?? ''))();
    addToken(cave, { actorId: [...cave.tokens][0]?.actorId, name: 'Placed by the user' });
    await removeMonsters({ keep: [] });
    expect(tokens()).toEqual(['Placed by the user']);
    expect(actors()).toContain('Goblin');
  });

  it('a monster they gave to a player stays', async () => {
    const [goblin] = await bring();
    await (await fight(goblin?.id ?? ''))();
    for (const actor of [[...cave.tokens][0]?.actor, [...game.actors].find(({ name }) => name === 'Goblin')]) Object.assign(actor ?? {}, { hasPlayerOwner: true });
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: [], kept: [] });
    expect(actors()).toContain('Goblin');
  });
});

describe('without a map', () => {
  const ready = async () => {
    const [one, two] = await bring(GOBLIN, { count: 2, onMap: false });
    await (await fight(hero.id, one?.id ?? '', two?.id ?? ''))();
  };

  it('takes them out of the actors, but not who has yet to fight', async () => {
    await ready();
    await bring(OGRE, { onMap: false });
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Goblin 1', 'Goblin 2'], kept: [] });
    expect(actors()).toEqual(['Mira', 'Ogre', 'Tordek', 'Wolf']);
  });

  it('leaves them where the DM can read what they carried, dead or alive, until they are removed', async () => {
    const [one] = await bring(GOBLIN, { count: 2, onMap: false });
    const end = await fight(hero.id, one?.id ?? '');
    (game.actors.get(one?.id ?? '')?.statuses as Set<string>).add('dead');
    await end();
    expect(readScene().creatures.find(({ id }) => id === one?.id)).toMatchObject({ name: 'Goblin 1', conditions: ['dead'] });
    expect(findCreature(one?.id ?? '').name).toBe('Goblin 1');
    // An unsearched body can be kept, and read later.
    await removeMonsters({ keep: ['Goblin 1'] });
    expect(readScene().creatures.map(({ name }) => name)).toContain('Goblin 1');
    await (await fight(hero.id, one?.id ?? ''))();
    await removeMonsters({ keep: [] });
    expect(readScene().creatures.map(({ name }) => name)).not.toContain('Goblin 1');
    expect(() => findCreature(one?.id ?? '')).toThrow(Rejection);
  });

  it('keeps one, who can be named again from then on', async () => {
    await ready();
    const names = () => readScene().creatures.map(({ name }) => name);
    expect(await removeMonsters({ keep: ['Goblin 2'] })).toEqual({ removed: ['Goblin 1'], kept: ['Goblin 2'] });
    expect(names()).toContain('Goblin 2');
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: [], kept: [] });
  });

  it('leaves one the user has put on the map since', async () => {
    await ready();
    const one = [...game.actors].find(({ name }) => name === 'Goblin 1');
    addToken(cave, { actorId: one?.id, name: 'Placed by the user' });
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: ['Goblin 2'], kept: [] });
    expect(actors()).toContain('Goblin 1');
  });

  it('never takes one who was made a companion', async () => {
    await ready();
    const [one, two] = [...game.actors].filter(({ name }) => name.startsWith('Goblin'));
    await one?.update({ [`flags.${MODULE_ID}.companion`]: true });
    await two?.update({ [`flags.${MODULE_ID}.companion`]: false });
    expect(await removeMonsters({ keep: [] })).toEqual({ removed: [], kept: [] });
  });
});
