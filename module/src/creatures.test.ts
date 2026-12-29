import { afterEach, describe, expect, it, vi } from 'vitest';
import { findCreature, readScene } from './creatures';
import { type FakeActor, PLAYER, addToken, companionFlags, hexMap, makeActor, makeScene, stubWorld } from './fake-world';
import { Rejection } from './rejection';

afterEach(() => vi.unstubAllGlobals());

const scene = (made: ReturnType<typeof makeScene>) => made as unknown as FoundryScene;
function table() {
  const hero = makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true, hp: 20 });
  const mira = makeActor({ name: 'Mira', flags: companionFlags, hasPlayerOwner: true });
  const goblin = makeActor();
  const cave = makeScene();
  const world = stubWorld({ actors: [hero, mira, goblin], scenes: [cave, makeScene({ name: 'Inn', active: false })] });
  return { hero, mira, goblin, cave, ...world };
}
const names = () => readScene().creatures.map(({ name }) => name);

describe('reading the scene', () => {
  it('counts every hex of a hex map, says how they lie and gives its units', () => {
    stubWorld({ scenes: [makeScene(hexMap())] });
    expect(readScene().scene).toMatchObject({ columns: 10, rows: 5, perSquare: 3, units: 'miles', hexes: 'in columns; those with an even col sit half a hex lower' });
  });

  it('gives the map, the party and the tokens, with a place counted from the corner of the map', () => {
    const { hero, goblin, cave } = table();
    addToken(scene(cave), { actorId: hero.id, actorLink: true, x: 700, y: 500 });
    const token = addToken(scene(cave), { actorId: goblin.id, name: 'Goblin 1', x: 500, y: 400, disposition: -1 });
    const read = readScene();
    expect(read).toMatchObject({ scene: { name: 'Cave', columns: 20, rows: 15, perSquare: 5, units: 'ft' }, scenes: [{ name: 'Cave' }, { name: 'Inn' }], fight: null, leftOut: 0 });
    expect(read.creatures).toEqual([
      expect.objectContaining({ id: hero.id, name: 'Tordek', kind: 'player', at: { col: 2, row: 1 }, hp: { value: 20, max: 20, temp: 0 }, speed: 30, canAct: true }),
      // One who is not on the map is known too, and a companion is one even if a player owns it.
      expect.objectContaining({ name: 'Mira', kind: 'companion', at: null }),
      expect.objectContaining({ id: `${cave.id}.${token.id}`, name: 'Goblin 1', kind: 'other', at: { col: 0, row: 0 }, disposition: 'hostile', ac: 15 }),
    ]);
  });

  it('knows who cannot act', () => {
    const { hero, mira } = table();
    hero.system.attributes.hp.value = 0;
    mira.statuses.add('stunned');
    expect(readScene().creatures.map(({ canAct }) => canAct)).toEqual([false, false]);
  });

  // For a fight without a map, before and between the fights.
  it('gives those who were brought in without a token, until they are dead', () => {
    const { goblin } = table();
    goblin.flags = { 'claude-dungeon-master': { spawn: 'turn-1' } };
    expect(names()).toEqual(['Tordek', 'Mira', 'Goblin']);
    goblin.flags = { 'claude-dungeon-master': { spawn: 'turn-1', companion: false } };
    // No longer a companion, and no monster either.
    expect(names()).toEqual(['Tordek', 'Mira']);
    goblin.flags = { 'claude-dungeon-master': { spawn: 'turn-1' } };
    goblin.statuses.add('dead');
    expect(names()).toEqual(['Tordek', 'Mira']);
  });

  it('tells the DM where the secret doors are that nobody has found', () => {
    const cave = makeScene({ walls: [{ c: [900, 400, 900, 500], door: 2 }, { c: [500, 400, 600, 400] }, { c: [1000, 400, 1000, 500], door: 1 }, { c: [1100, 900, 1300, 900], door: 2, ds: 2 }] });
    stubWorld({ scenes: [cave] });
    const [first, , , last] = [...scene(cave).walls];
    expect(readScene().scene?.secretDoors).toEqual([{ id: first?.id, at: { col: 4, row: 0 } }, { id: last?.id, at: { col: 7, row: 5 } }]);
  });

  it('names the file of the map that the scene was made of', () => {
    const drawn = makeScene({ flags: { 'claude-dungeon-master': { map: `${'0'.repeat(32)}.webp` } } });
    stubWorld({ scenes: [drawn] });
    expect(readScene().scene?.map).toBe(`${'0'.repeat(32)}.webp`);
    stubWorld({ scenes: [makeScene()] });
    expect(readScene().scene?.map).toBeNull();
  });

  it('names the locked doors, but not those that are secret', () => {
    const cellar = makeScene({ walls: [{ c: [900, 400, 900, 500], door: 1, ds: 2 }, { c: [1000, 400, 1000, 500], door: 1 }, { c: [1100, 900, 1300, 900], door: 2, ds: 2 }] });
    stubWorld({ scenes: [cellar] });
    const [locked] = [...(cellar as unknown as FoundryScene).walls];
    expect(readScene().scene?.lockedDoors).toEqual([{ id: locked?.id, at: { col: 4, row: 0 } }]);
  });

  it('works without a scene', () => {
    stubWorld({ actors: [makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true })] });
    expect(readScene()).toMatchObject({ scene: null, creatures: [{ name: 'Tordek' }] });
  });

  // A player can write anything into the sheet they own.
  it('leaves out who cannot be read, and keeps the others', () => {
    const { hero } = table();
    (hero as { system: unknown }).system = { attributes: { hp: 'x' } };
    expect(names()).toEqual(['Mira']);
    expect(readScene().leftOut).toBe(1);
  });
});

describe('finding a creature', () => {
  it('gives an unlinked token an actor of its own', () => {
    const { goblin, cave } = table();
    const one = addToken(scene(cave), { actorId: goblin.id });
    const found = findCreature(`${cave.id}.${one.id}`);
    expect(found.actor).toBe(one.actor);
    expect(found.actor).not.toBe(goblin as unknown);
    expect(found.token).toBe(one);
  });

  it('finds the party wherever it is, with its token if there is one', () => {
    const { hero, cave } = table();
    expect(findCreature(hero.id)).toMatchObject({ kind: 'player', token: null });
    const token = addToken(scene(cave), { actorId: hero.id, actorLink: true });
    expect(findCreature(hero.id).token).toBe(token);
  });

  it.each([
    ['nobody', () => 'actor99999999999'],
    ['a token that is gone', ({ cave }: ReturnType<typeof table>) => `${cave.id}.token99999999999`],
    ['someone who is in the world and takes no part', ({ goblin }: { goblin: FakeActor }) => goblin.id],
  ])('refuses %s', (_case, id) => {
    const all = table();
    expect(() => findCreature(id(all))).toThrow(Rejection);
  });
});

it('a player who owns a monster does not play it', () => {
  const pet = makeActor({ name: 'Wolf', hasPlayerOwner: true });
  const cave = makeScene();
  stubWorld({ actors: [pet], scenes: [cave] });
  addToken(scene(cave), { actorId: pet.id, actorLink: true });
  expect(readScene().creatures).toMatchObject([{ name: 'Wolf', kind: 'other' }]);
  expect(PLAYER).toBeTruthy();
});
