import type { MapScene } from '@dungeon/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findCreature, readScene } from './creatures';
import { DM, addToken, compendiumDocument, companionFlags, hexMap, makeActor, makeScene, stubWorld } from './fake-world';
import { Rejection } from './rejection';
import { activateScene, createCompanion, moveToken, readSceneWithLabels, revealDoor, revealLabel, spawn, unlockDoor } from './scenes';

afterEach(() => vi.unstubAllGlobals());

const as = (scene: ReturnType<typeof makeScene>) => scene as unknown as FoundryScene;
const from = (document: FoundryDocument) => ({ entry: vi.fn(() => Promise.resolve({ document, entry: (document as { uuid?: string }).uuid ?? '' })) });
const GOBLIN = compendiumDocument('Goblin', { type: 'npc', hp: 7 });
const goblins = { entry: GOBLIN.uuid, count: 3, disposition: 'hostile' as const, onMap: true };

describe('bringing in creatures', () => {
  it('puts numbered tokens in the open on free squares', async () => {
    const cave = makeScene();
    const { create } = stubWorld({ scenes: [cave] });
    const { creatures } = await spawn('c1', { ...goblins, at: { col: 0, row: 0 } }, from(GOBLIN));
    expect(creatures.map(({ name }) => name)).toEqual(['Goblin 1', 'Goblin 2', 'Goblin 3']);
    expect(new Set(creatures.map(({ at }) => JSON.stringify(at))).size).toBe(3);
    expect(creatures[0]?.at).toEqual({ col: 0, row: 0 });
    for (const token of as(cave).tokens) expect(token).toMatchObject({ hidden: false, disposition: -1, actorLink: false });
    // Nobody may open its sheet.
    expect(create.actors.mock.calls[0]?.[0]).toMatchObject([{ ownership: { default: 0 } }]);
    for (const { id } of creatures) expect(findCreature(id).actor.system.attributes.hp.value).toBe(7);
  });

  it('puts them at the start square of a drawn map when no place is given', async () => {
    const cave = makeScene({ flags: { 'claude-dungeon-master': { start: { col: 2, row: 1 } } } });
    stubWorld({ scenes: [cave] });
    const { creatures } = await spawn('c1', { ...goblins, count: 1 }, from(GOBLIN));
    expect(creatures[0]?.at).toEqual({ col: 2, row: 1 });
  });

  it('puts nobody inside a pillar, even when its square is named', async () => {
    // Walls all around the middle of square 2,2, as a pillar has.
    const inside = ({ x, y }: FoundryPoint) => Math.hypot(x - 750, y - 650) < 34;
    const cave = makeScene({ blocks: (from, to) => inside(from) !== inside(to) });
    stubWorld({ scenes: [cave] });
    const { creatures } = await spawn('c1', { ...goblins, at: { col: 2, row: 2 } }, from(GOBLIN));
    expect(creatures).toHaveLength(3);
    for (const { at } of creatures) {
      expect(at).not.toEqual({ col: 2, row: 2 });
      expect(Math.max(Math.abs((at?.col ?? 0) - 2), Math.abs((at?.row ?? 0) - 2))).toBeLessThanOrEqual(1);
    }
  });

  it('puts no large creature over a pillar', async () => {
    // A pillar in square 3,3, which a creature two squares wide at 2,2 would cover.
    const inside = ({ x, y }: FoundryPoint) => Math.hypot(x - 850, y - 750) < 34;
    const cave = makeScene({ blocks: (from, to) => inside(from) !== inside(to) });
    const ogre = compendiumDocument('Ogre', { type: 'npc', hp: 59, prototypeToken: { width: 2, height: 2 } });
    stubWorld({ scenes: [cave] });
    const { creatures } = await spawn('c1', { ...goblins, entry: ogre.uuid, count: 1, at: { col: 2, row: 2 } }, from(ogre));
    const { col = 0, row = 0 } = creatures[0]?.at ?? {};
    expect(col <= 3 && col + 2 > 3 && row <= 3 && row + 2 > 3).toBe(false);
  });

  it('does it once, though the record of it was lost, and makes the kind of monster once', async () => {
    const cave = makeScene();
    const { create } = stubWorld({ scenes: [cave] });
    const first = await spawn('c1', goblins, from(GOBLIN));
    expect(await spawn('c1', goblins, from(GOBLIN))).toEqual(first);
    expect([...as(cave).tokens]).toHaveLength(3);
    const more = await spawn('c2', { ...goblins, count: 1 }, from(GOBLIN));
    expect(more.creatures.map(({ name }) => name)).toEqual(['Goblin 4']);
    expect(create.actors).toHaveBeenCalledOnce();
  });

  it('gives a single one its own name', async () => {
    stubWorld({ scenes: [makeScene()] });
    const { creatures } = await spawn('c1', { ...goblins, count: 1, name: 'Snarl' }, from(GOBLIN));
    expect(creatures).toMatchObject([{ name: 'Snarl' }]);
  });

  it('puts one of the party on the map, once', async () => {
    const hero = makeActor({ name: 'Tordek', type: 'character', hasPlayerOwner: true });
    const cave = makeScene();
    stubWorld({ actors: [hero], scenes: [cave] });
    const args = { creatureId: hero.id, count: 1, disposition: 'friendly' as const, onMap: true };
    expect(await spawn('c1', args, from(GOBLIN))).toMatchObject({ creatures: [{ id: hero.id, name: 'Tordek' }] });
    expect([...as(cave).tokens]).toMatchObject([{ actorLink: true, actorId: hero.id }]);
    await expect(spawn('c2', args, from(GOBLIN))).rejects.toThrow(/on the map/);
  });

  it('makes one creature for each without a map', async () => {
    stubWorld();
    await expect(spawn('c1', goblins, from(GOBLIN))).rejects.toThrow(/no scene/i);
    const made = await spawn('c2', { ...goblins, count: 2, onMap: false }, from(GOBLIN));
    expect(made.creatures).toMatchObject([{ name: 'Goblin 1', at: null }, { name: 'Goblin 2', at: null }]);
    expect(await spawn('c2', { ...goblins, count: 2, onMap: false }, from(GOBLIN))).toEqual(made);
    for (const { id } of made.creatures) expect(findCreature(id).kind).toBe('other');
  });
});

describe('a companion', () => {
  it('is made once, for everyone to see and nobody else to play', async () => {
    const { create } = stubWorld();
    const mira = compendiumDocument('Priest', { type: 'npc', flags: { x: 'TRAITOR' }, prototypeToken: { flags: { x: 'TRAITOR' } }, system: { details: { biography: { value: 'TRAITOR' } } } });
    const made = await createCompanion('c1', { entry: 'e', name: 'Mira' }, from(mira));
    expect(await createCompanion('c1', { entry: 'e', name: 'Mira' }, from(mira))).toEqual(made);
    expect(create.actors).toHaveBeenCalledOnce();
    expect(create.actors.mock.calls[0]?.[0]).toMatchObject([
      { name: 'Mira', flags: companionFlags, ownership: { default: 2 }, prototypeToken: { name: 'Mira', actorLink: true, disposition: 1 } },
    ]);
    expect(findCreature(made.id).kind).toBe('companion');
    // Everyone can open the sheet.
    expect(JSON.stringify(create.actors.mock.calls)).not.toContain('TRAITOR');
  });
});

it.each([true, false])('monsters bring no writing for the Game Master with them, as players are sent it (on the map: %s)', async (onMap) => {
  const { create } = stubWorld({ scenes: [makeScene()] });
  await spawn('c1', { ...goblins, onMap }, from(compendiumDocument('Goblin', { type: 'npc', system: { details: { biography: { value: 'TRAITOR' } } } })));
  expect(create.actors).toHaveBeenCalledOnce();
  expect(JSON.stringify(create.actors.mock.calls)).not.toContain('TRAITOR');
});

describe('moving', () => {
  function onMap(options?: Parameters<typeof makeScene>[0]) {
    const goblin = makeActor();
    const cave = makeScene(options);
    stubWorld({ actors: [goblin], scenes: [cave] });
    const token = addToken(as(cave), { actorId: goblin.id, x: 500, y: 400 });
    return { cave, goblin, token, id: `${cave.id}.${token.id}` };
  }

  it('walks from square to square and says how far that is', async () => {
    const { id, token } = onMap();
    expect(await moveToken({ creatureId: id, path: [{ col: 2, row: 0 }, { col: 4, row: 3 }] })).toEqual({
      // Two straight, then three of which two are diagonal.
      name: 'Goblin', from: { col: 0, row: 0 }, to: { col: 4, row: 3 }, distance: 25, units: 'ft', speed: 30,
    });
    expect(token._source).toEqual({ x: 900, y: 700 });
    // The same again, after a crash, goes nowhere.
    expect(await moveToken({ creatureId: id, path: [{ col: 4, row: 3 }] })).toMatchObject({ distance: 0 });
    expect(token.move).toHaveBeenCalledOnce();
  });

  it('measures hexes as Foundry does, in the units of the map', async () => {
    const hexes = hexMap();
    const goblin = makeActor();
    const wilds = makeScene(hexes);
    stubWorld({ actors: [goblin], scenes: [wilds] });
    const token = addToken(as(wilds), { actorId: goblin.id, x: 400, y: 450 });
    const id = `${wilds.id}.${token.id}`;
    // The far column, which the width over the size of a hex would leave off the map.
    expect(await moveToken({ creatureId: id, path: [{ col: 9, row: 2 }] })).toMatchObject({ from: { col: 0, row: 0 }, to: { col: 9, row: 2 }, distance: 12, units: 'miles' });
    expect(hexes.grid.measurePath).toHaveBeenCalledExactlyOnceWith([{ i: 4, j: 5 }, { i: 6, j: 14 }]);
  });

  it.each([
    ['off the map', {}, { col: 20, row: 0 }, /map/],
    ['through a wall', { blocks: () => true }, { col: 2, row: 0 }, /wall/],
  ])('does not go %s', async (_case, options, to, why) => {
    const { id, token } = onMap(options);
    await expect(moveToken({ creatureId: id, path: [to] })).rejects.toThrow(why);
    expect(token.move).not.toHaveBeenCalled();
  });

  it('does not end where somebody stands, unless they are dead', async () => {
    const { id, cave, goblin } = onMap();
    const other = addToken(as(cave), { actorId: goblin.id, name: 'Goblin 2', x: 600, y: 400 });
    await expect(moveToken({ creatureId: id, path: [{ col: 1, row: 0 }] })).rejects.toThrow(/Goblin 2/);
    other.actor?.statuses.add('dead');
    await moveToken({ creatureId: id, path: [{ col: 1, row: 0 }] });
  });

  it('needs a token on the map', async () => {
    const hero = makeActor({ type: 'character', hasPlayerOwner: true });
    stubWorld({ actors: [hero] });
    await expect(moveToken({ creatureId: hero.id, path: [{ col: 1, row: 0 }] })).rejects.toThrow(Rejection);
  });
});

describe('showing a scene', () => {
  it('waits until it is drawn', async () => {
    const [cave, inn] = [makeScene(), makeScene({ name: 'Inn', active: false })];
    stubWorld({ scenes: [cave, inn] });
    expect(await activateScene({ sceneId: inn.id }, from(GOBLIN))).toEqual({ id: inn.id, name: 'Inn' });
    expect(canvas.scene?.id).toBe(inn.id);
    await expect(activateScene({ sceneId: 'scene99999999999' }, from(GOBLIN))).rejects.toThrow(Rejection);
  });

  it('copies one from a compendium once, without what would give it away', async () => {
    const { create } = stubWorld();
    const map = compendiumDocument('Crypt', {
      name: 'Crypt of the traitor', active: true, tokens: [{ name: 'Traitor' }], notes: [{ text: 'secret' }], regions: [{}], walls: [{ c: [1] }, { c: [2], door: 1, ds: 2 }, { c: [3], door: 2, ds: 2, doorSound: 'stone', flags: { x: 'TRAITOR' } }],
      tiles: [{ hidden: true }, { hidden: false, flags: { x: 'TRAITOR' } }], drawings: [{ hidden: true }, { text: 'Trap' }], sounds: [{ hidden: true }], lights: [{ hidden: true }, { x: 1, flags: { x: 'TRAITOR' } }],
    });
    const { id } = await activateScene({ entry: 'e' }, from(map));
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({
      tokens: [], notes: [], regions: [], drawings: [], tiles: [{ hidden: false }], sounds: [], lights: [{ x: 1 }], active: false,
      walls: [{ c: [1] }, { c: [2], door: 1, ds: 2 }, { c: [3], door: 2, ds: 2, doorSound: 'stone', flags: {} }],
    });
    expect(JSON.stringify(create.scene.mock.calls)).not.toContain('TRAITOR');
    expect((await activateScene({ entry: 'e' }, from(map))).id).toBe(id);
    expect(create.scene).toHaveBeenCalledOnce();
  });

  it.each([
    ['has no light at all', { lights: [] }, true],
    ['has only lights that are switched off', { lights: [{ hidden: true }] }, true],
    ['has a light of its own', { lights: [{ x: 1 }] }, false],
  ])('lights a copy of one that %s: %o', async (_, data, enabled) => {
    const { create } = stubWorld();
    const map = compendiumDocument('Crypt', { ...data, environment: { darknessLevel: 0.2, globalLight: { enabled: false, bright: true } } });
    await activateScene({ entry: 'e' }, from(map));
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({ environment: { darknessLevel: 0.2, globalLight: { enabled, bright: true } } });
  });
});

describe('the labels of a map', () => {
  const drawing = (_id: string, text: string, x: number, y: number, changes: object = {}) => ({ _id, text, x, y, shape: { width: 200, height: 100 }, hidden: false, ...changes });
  const MILL = 'label00000000001';
  const NOTE = 'label00000000002';
  const source = compendiumDocument('Wilds', {
    drawings: [
      drawing(MILL, 'Old <b>Mill</b>', 500, 400, { author: 'somebodyElse0001', locked: false, flags: { x: 'TRAITOR' } }),
      drawing(NOTE, 'Ambush', 700, 400, { hidden: true }),
      drawing('label00000000003', '', 900, 900),
    ],
  });
  const copy = () => makeScene({ flags: { 'claude-dungeon-master': { copyOf: 'e' } } });

  it('are given with their squares, from the scene it was copied from, and whether players see them', async () => {
    stubWorld({ scenes: [copy()] });
    const library = from(source);
    expect((await readSceneWithLabels(library)).scene?.labels).toEqual([
      { id: MILL, text: 'Old <b>Mill</b>', at: { col: 1, row: 0 }, shown: false },
      { id: NOTE, text: 'Ambush', at: { col: 3, row: 0 }, shown: false },
    ]);
    expect(library.entry).toHaveBeenCalledWith('e', 'Scene');
  });

  it.each([
    ['a scene that was not copied', makeScene(), () => from(source)],
    ['one whose compendium is closed now', copy(), () => ({ entry: vi.fn(() => Promise.reject(new Rejection('closed'))) })],
  ])('are left out of %s', async (_, scene, library) => {
    stubWorld({ scenes: [scene] });
    const read = await readSceneWithLabels(library());
    expect(read.scene?.name).toBe('Cave');
    expect(read.scene).not.toHaveProperty('labels');
  });

  it('is drawn where the adventure has it, for everyone, once', async () => {
    const scene = copy();
    stubWorld({ scenes: [scene] });
    const args = { sceneId: scene.id, labelId: MILL };
    const shown = { text: 'Old <b>Mill</b>', at: { col: 1, row: 0 } };
    expect(await revealLabel(args, from(source))).toEqual(shown);
    expect(await revealLabel(args, from(source))).toEqual(shown);
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledExactlyOnceWith('Drawing', [expect.objectContaining({
      _id: MILL, text: 'Old <b>Mill</b>', x: 500, y: 400, hidden: false, locked: true, author: DM, flags: {},
    })], { keepId: true });
    expect(JSON.stringify(vi.mocked(scene.createEmbeddedDocuments).mock.calls)).not.toContain('TRAITOR');
    expect((await readSceneWithLabels(from(source))).scene?.labels?.map(({ shown: on }) => on)).toEqual([true, false]);
  });

  it.each([
    ['one the map keeps hidden', { labelId: NOTE }, /not for the players/],
    ['one that is not there', { labelId: 'label99999999999' }, /no label/],
    ['one of a scene that is gone', { labelId: MILL, sceneId: 'scene99999999999' }, /no label/],
  ])('does not show %s', async (_, args, why) => {
    const scene = copy();
    stubWorld({ scenes: [scene] });
    await expect(revealLabel({ sceneId: scene.id, ...args }, from(source))).rejects.toThrow(why);
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe('a secret door that is found', () => {
  const door = (changes: object = {}) => ({ c: [900, 400, 900, 500], door: 2, ds: 0, ...changes });
  function cave(changes: object = {}) {
    const scene = makeScene({ walls: [{ c: [500, 400, 600, 400] }, door(changes)] });
    stubWorld({ scenes: [scene] });
    const [wall, found] = [...as(scene).walls];
    if (!wall || !found) throw new Error('no walls');
    // eslint-disable-next-line @typescript-eslint/unbound-method -- mocks
    return { wall, found, updates: [wall.update, found.update] as const, args: { sceneId: scene.id, doorId: found.id } };
  }

  it('becomes a door like any other, as shut as it was', async () => {
    const { found, updates, args } = cave();
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 0 }, locked: false });
    expect(updates[1]).toHaveBeenCalledExactlyOnceWith({ door: 1 });
    expect(found.ds).toBe(0);
    expect(updates[0]).not.toHaveBeenCalled();
  });

  it('is changed once, though the record of it was lost', async () => {
    const { updates, args } = cave({ ds: 2 });
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 0 }, locked: true });
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 0 }, locked: true });
    expect(updates[1]).toHaveBeenCalledOnce();
  });

  it('is not made of a wall, nor where there is none', async () => {
    const { wall, updates, args } = cave();
    await expect(revealDoor({ ...args, doorId: wall.id })).rejects.toThrow(Rejection);
    await expect(revealDoor({ ...args, doorId: 'wall999999999999' })).rejects.toThrow(Rejection);
    await expect(revealDoor({ ...args, sceneId: 'scene99999999999' })).rejects.toThrow(Rejection);
    expect(updates[0]).not.toHaveBeenCalled();
  });
});

describe('a secret door of a map that is in no way in its walls', () => {
  const map = { 'claude-dungeon-master': { map: `${'0a'.repeat(16)}.webp` } };
  type C = [number, number, number, number];
  type Way = { open: C[]; add: C[]; door: C };
  function vault(walls: { c: number[]; door?: number; sight?: number; move?: number }[]) {
    const scene = makeScene({ flags: map, walls });
    stubWorld({ scenes: [scene] });
    return { scene, sceneId: scene.id, now: () => [...as(scene).walls].map(({ c, door }) => (door ? `door ${c.join()}` : c.join())).sort() };
  }
  /** A way of 100 pixels through a wall between x = 900 and x = 1000. */
  const wayAt = (y: number): Way => ({
    open: [[900, y, 900, y + 100], [1_000, y, 1_000, y + 100]],
    add: [[900, y, 950, y], [950, y, 1_000, y], [900, y + 100, 950, y + 100], [950, y + 100, 1_000, y + 100]],
    door: [950, y, 950, y + 100],
  });
  const FACES = [{ c: [900, 1_000, 900, 400] }, { c: [1_000, 400, 1_000, 1_000] }, { c: [500, 400, 900, 400] }];
  const [one, other] = [wayAt(500), wayAt(800)];
  const adds = (...ways: Way[]) => ways.flatMap(({ add, door }) => [...add.map(String), `door ${door.join()}`]);
  const WITH_ONE = [...adds(one), '500,400,900,400', '900,1000,900,600', '900,500,900,400', '1000,400,1000,500', '1000,600,1000,1000'].sort();

  it('is given a way through the walls when it is found, and once', async () => {
    const { scene, sceneId, now } = vault(FACES);
    expect(await revealDoor({ sceneId, ...one })).toEqual({ at: { col: 4, row: 1 }, locked: false });
    expect(now()).toEqual(WITH_ONE);
    const calls = [scene.createEmbeddedDocuments.mock.calls.length, scene.deleteEmbeddedDocuments.mock.calls.length];
    expect(await revealDoor({ sceneId, ...one })).toEqual({ at: { col: 4, row: 1 }, locked: false });
    expect(now()).toEqual(WITH_ONE);
    expect([scene.createEmbeddedDocuments.mock.calls.length, scene.deleteEmbeddedDocuments.mock.calls.length]).toEqual(calls);
  });

  it.each([[[one, other]], [[other, one]]])('may be one of several in a wall, in any order', async (ways) => {
    const { sceneId, now } = vault(FACES);
    for (const way of ways) await revealDoor({ sceneId, ...way });
    expect(now()).toEqual([...adds(one, other), '500,400,900,400', '900,1000,900,900', '900,800,900,600', '900,500,900,400', '1000,400,1000,500', '1000,600,1000,800', '1000,900,1000,1000'].sort());
  });

  it('is finished if Foundry stopped before the old walls were gone, and never leaves a hole until then', async () => {
    const { scene, sceneId, now } = vault(FACES);
    scene.deleteEmbeddedDocuments.mockRejectedValueOnce(new Error('gone'));
    await expect(revealDoor({ sceneId, ...one })).rejects.toThrow('gone');
    // All that is new came first.
    expect(now()).toEqual(expect.arrayContaining([...WITH_ONE, '900,1000,900,400', '1000,400,1000,1000']));
    expect(await revealDoor({ sceneId, ...one })).toMatchObject({ locked: false });
    expect(now()).toEqual(WITH_ONE);
  });

  it('is finished also if the door alone is there', async () => {
    const { sceneId, now } = vault([...FACES, { c: [950, 600, 950, 500], door: 1 }]);
    await revealDoor({ sceneId, ...one });
    expect(now()).toEqual(WITH_ONE.map((wall) => (wall.startsWith('door') ? 'door 950,600,950,500' : wall)).sort());
  });

  it('leaves what is kept of a wall with settings of its own as that was', async () => {
    const own = { move: 20, sight: 10, light: 30, sound: 0, dir: 1, threshold: { light: 10, sight: null, sound: null, attenuation: true } };
    const { scene, sceneId, now } = vault([{ c: [900, 1_000, 900, 400], ...own }, { c: [1_000, 400, 1_000, 1_000], move: 0 }]);
    await revealDoor({ sceneId, ...one });
    expect(now()).toEqual(WITH_ONE.filter((wall) => wall !== '500,400,900,400'));
    const made = scene.createEmbeddedDocuments.mock.calls[0]?.[1];
    // The same way round, as a wall can stop from one side only.
    expect(made).toEqual(expect.arrayContaining([
      { door: 0, ds: 0, c: [900, 1_000, 900, 600], ...own }, { door: 0, ds: 0, c: [900, 500, 900, 400], ...own }, { door: 0, ds: 0, c: [1_000, 400, 1_000, 500], move: 0 },
    ]));
  });

  it('is locked when it is found if it was said to be, and not again once it was unlocked', async () => {
    const { scene, sceneId } = vault(FACES);
    const args = { sceneId, ...one, locked: true as const };
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 1 }, locked: true });
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 1 }, locked: true });
    const { lockedDoors = [] } = readScene().scene ?? {};
    expect(lockedDoors).toMatchObject([{ at: { col: 4, row: 1 } }]);
    await unlockDoor({ sceneId, doorId: lockedDoors[0]!.id });
    expect(await revealDoor(args)).toEqual({ at: { col: 4, row: 1 }, locked: false });
    expect([...as(scene).walls].filter(({ door }) => door).map(({ ds }) => ds)).toEqual([0]);
  });

  it('leaves what is kept of a wall as that was, and doors alone', async () => {
    const { scene, sceneId, now } = vault([{ c: [900, 400, 900, 1_000], sight: 30 }, { c: [1_000, 400, 1_000, 1_000], door: 1 }]);
    await revealDoor({ sceneId, ...one });
    expect(now()).toContain('door 1000,400,1000,1000');
    expect(scene.createEmbeddedDocuments.mock.calls[0]?.[1]).toContainEqual(expect.objectContaining({ c: [900, 400, 900, 500], sight: 30 }));
  });

  it('has to be there', async () => {
    const { scene, sceneId } = vault([{ c: [500, 400, 900, 400] }]);
    await expect(revealDoor({ sceneId, ...one })).rejects.toThrow(Rejection);
    await expect(revealDoor({ sceneId: 'scene99999999999', ...one })).rejects.toThrow(Rejection);
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it('is told of, as all doors that everyone sees, when the scene is read, but not on a scene of another kind', async () => {
    vault([{ c: [500, 400, 600, 400] }, { c: [900, 400, 900, 500], door: 1 }, { c: [1, 2, 3, 4], door: 2 }]);
    expect((await readSceneWithLabels(from(GOBLIN))).scene?.doors).toEqual([[900, 400, 900, 500]]);
    stubWorld({ scenes: [makeScene({ walls: [{ c: [900, 400, 900, 500], door: 1 }] })] });
    expect((await readSceneWithLabels(from(GOBLIN))).scene).not.toHaveProperty('doors');
  });
});

describe('a locked door', () => {
  function cellar(door: number, ds: number) {
    const scene = makeScene({ walls: [{ c: [500, 400, 600, 400] }, { c: [900, 400, 900, 500], door, ds }] });
    stubWorld({ scenes: [scene] });
    const [wall, found] = [...as(scene).walls];
    if (!wall || !found) throw new Error('no walls');
    // eslint-disable-next-line @typescript-eslint/unbound-method -- mocks
    return { wall, found, update: found.update, args: { sceneId: scene.id, doorId: found.id } };
  }

  it('is unlocked and left shut', async () => {
    const { update, args } = cellar(1, 2);
    expect(await unlockDoor(args)).toEqual({ at: { col: 4, row: 0 } });
    expect(update).toHaveBeenCalledExactlyOnceWith({ ds: 0 });
  });

  it('is unlocked once, though the record of it was lost', async () => {
    const { update, args } = cellar(1, 2);
    await unlockDoor(args);
    expect(await unlockDoor(args)).toEqual({ at: { col: 4, row: 0 } });
    expect(update).toHaveBeenCalledOnce();
  });

  it('is not a secret door, a wall, or nothing', async () => {
    const secret = cellar(2, 2);
    await expect(unlockDoor(secret.args)).rejects.toThrow(Rejection);
    await expect(unlockDoor({ ...secret.args, doorId: secret.wall.id })).rejects.toThrow(Rejection);
    await expect(unlockDoor({ ...secret.args, sceneId: 'scene99999999999' })).rejects.toThrow(Rejection);
    expect(secret.update).not.toHaveBeenCalled();
  });
});

describe('a map from the library', () => {
  const file = `${'0a'.repeat(16)}.png`;
  const map: MapScene = {
    file, width: 2_000, height: 1_500, gridSize: 100, lit: false,
    walls: [
      { c: [0, 0, 100, 0], kind: 'wall' },
      { c: [100, 0, 200, 0], kind: 'door' },
      { c: [200, 0, 300, 0], kind: 'window' },
      { c: [300, 0, 400, 0], kind: 'object' },
    ],
    lights: [{ x: 50, y: 60, range: 4, color: '#ffaa00', alpha: 0.5 }],
  };
  const served = (ok = true) => {
    const fetched = vi.fn(() => Promise.resolve({ ok }));
    vi.stubGlobal('fetch', fetched);
    return fetched;
  };

  it('becomes a scene with its picture, grid, walls, doors and lights, when it is put on the table', async () => {
    const inn = makeScene({ name: 'Inn' });
    const { create } = stubWorld({ scenes: [inn] });
    const fetched = served();
    const shown = await activateScene({ map }, from(GOBLIN));
    expect(fetched).toHaveBeenCalledWith(`assets/claude-dungeon-master/maps/${file}`, { method: 'HEAD' });
    // Nothing in it says what it is.
    expect(shown.name).toBe('Map 0a0a0a');
    expect(create.scene.mock.calls[0]?.[0]).toEqual({
      name: 'Map 0a0a0a', active: false, width: 2_000, height: 1_500, padding: 0,
      background: { src: `assets/claude-dungeon-master/maps/${file}` },
      grid: { type: 1, size: 100, distance: 5, units: 'ft' },
      tokenVision: true,
      environment: { globalLight: { enabled: false } },
      walls: [
        { c: [0, 0, 100, 0] },
        { c: [100, 0, 200, 0], door: 1 },
        { c: [200, 0, 300, 0], light: 30, sight: 30, threshold: { light: 10, sight: 10, attenuation: true } },
        { c: [300, 0, 400, 0], move: 0 },
      ],
      lights: [{ x: 50, y: 60, config: { dim: 20, bright: 10, color: '#ffaa00', alpha: 0.5 } }],
      flags: { 'claude-dungeon-master': { map: file } },
    });
    expect(canvas.scene?.id).toBe(shown.id);
    // The user's own scene is left as it was.
    expect(inn).toMatchObject({ name: 'Inn', flags: {} });
  });

  const named = (kind: string) => `${'0b'.repeat(16)}.${kind}`;
  const inMaps = (kind: string) => `assets/claude-dungeon-master/maps/${named(kind)}`;
  const tile = { file: named('webp'), x: 10, y: 20, width: 200, height: 100 };
  const sound = { file: named('ogg'), x: 100, y: 200, radius: 30, volume: 0.5 };

  it('has its tiles, which nobody moves by accident, and its sounds', async () => {
    const { create } = stubWorld();
    const fetched = served();
    const roof = { ...tile, file: named('svg'), elevation: 20, texture: { scaleX: 2, fit: 'cover' as const }, occlusion: { mode: 1 as const, alpha: 0 } };
    await activateScene({ map: { ...map, tiles: [tile, tile, roof], sounds: [{ ...sound, walls: false }] } }, from(GOBLIN));
    const made = { x: 10, y: 20, width: 200, height: 100, locked: true, hidden: false };
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({
      tiles: [
        { ...made, texture: { src: inMaps('webp') } },
        { ...made, texture: { src: inMaps('webp') } },
        { ...made, elevation: 20, texture: { scaleX: 2, fit: 'cover', src: inMaps('svg') }, occlusion: { mode: 1, alpha: 0 } },
      ],
      sounds: [{ path: inMaps('ogg'), x: 100, y: 200, radius: 30, volume: 0.5, walls: false, hidden: false }],
    });
    expect(JSON.stringify(create.scene.mock.calls[0]?.[0])).not.toContain('"file"');
    // Each file is asked for once, also if it is there several times.
    expect(fetched).toHaveBeenCalledTimes(4);
  });

  it('is made without a tile or sound whose file Foundry does not have', async () => {
    const { create } = stubWorld();
    vi.stubGlobal('fetch', vi.fn((src: string) => Promise.resolve({ ok: !/svg|ogg/.test(src) })));
    await activateScene({ map: { ...map, tiles: [{ ...tile, file: named('svg') }, tile], sounds: [sound] } }, from(GOBLIN));
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({ tiles: [{ texture: { src: inMaps('webp') } }], sounds: [] });
  });

  it('that is only to look at has no grid, and says of itself that it is that', async () => {
    const { create } = stubWorld();
    served();
    const { id } = await activateScene({ map: { ...map, walls: [], lights: [], lit: true, picture: true } }, from(GOBLIN));
    // Also when it is shown again by its own name.
    expect(await activateScene({ sceneId: id }, from(GOBLIN))).toMatchObject({ id, picture: true });
    // Nobody measures on it in feet.
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({ grid: { type: 0, size: 100, distance: 1, units: '' }, tokenVision: false, flags: { 'claude-dungeon-master': { map: file, picture: true } } });
    expect(readScene().scene).toMatchObject({ map: file, picture: true });
    stubWorld({ scenes: [makeScene()] });
    expect(readScene().scene).not.toHaveProperty('picture');
  });

  it('that is only to look at takes nobody on it, whatever else is asked', async () => {
    const actor = makeActor({ type: 'character', hasPlayerOwner: true, name: 'Tordek' });
    const scene = makeScene({ flags: { 'claude-dungeon-master': { map: file, picture: true } } });
    stubWorld({ actors: [actor], scenes: [scene] });
    const token = addToken(as(scene), { actorId: actor.id, actorLink: true });
    await expect(spawn('c1', { entry: 'e', count: 1, disposition: 'hostile', onMap: true }, from(GOBLIN))).rejects.toThrow(/only to look at/);
    await expect(moveToken({ creatureId: actor.id, path: [{ col: 3, row: 3 }] })).rejects.toThrow(/only to look at/);
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(token.move).not.toHaveBeenCalled();
    // Who is not on the map can still come in.
    expect((await spawn('c2', { entry: 'e', count: 1, disposition: 'hostile', onMap: false }, from(GOBLIN))).creatures).toHaveLength(1);
  });

  it('has squares of as many feet as the map says, and its lights reach as many squares', async () => {
    const { create } = stubWorld({ scenes: [makeScene()] });
    served();
    await activateScene({ map: { ...map, feet: 10 } }, from(GOBLIN));
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({ grid: { distance: 10, units: 'ft' }, lights: [{ config: { dim: 40, bright: 20 } }] });
  });

  it('is made once, however often it is shown, and though the record of that was lost', async () => {
    const { create } = stubWorld({ scenes: [makeScene()] });
    served();
    const first = await activateScene({ map }, from(GOBLIN));
    expect(await activateScene({ map }, from(GOBLIN))).toEqual(first);
    expect(create.scene).toHaveBeenCalledOnce();
  });

  it('has secret and locked doors, and keeps where its creatures are first put', async () => {
    const { create } = stubWorld({ scenes: [makeScene()] });
    served();
    await activateScene({ map: { ...map, walls: [{ c: [0, 0, 100, 0], kind: 'secret' }, { c: [100, 0, 200, 0], kind: 'locked' }], start: { col: 3, row: 2 } } }, from(GOBLIN));
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({
      walls: [{ c: [0, 0, 100, 0], door: 2 }, { c: [100, 0, 200, 0], door: 1, ds: 2 }],
      flags: { 'claude-dungeon-master': { map: file, start: { col: 3, row: 2 } } },
    });
  });

  it('has walls, doors and lights with the settings that they were drawn with, and a darkness', async () => {
    const { create } = stubWorld({ scenes: [makeScene()] });
    served();
    const terrain = { c: [0, 0, 100, 0] as [number, number, number, number], move: 20 as const, sight: 10 as const, light: 10 as const, sound: 0 as const };
    const far = { dir: 2 as const, threshold: { light: null, sight: 15, sound: null, attenuation: false } };
    const light = { x: 50, y: 60, rotation: 90, walls: false, vision: true, config: { dim: 40, bright: 20, angle: 60, color: null, animation: { type: 'torch', speed: 3 }, darkness: { min: 0.3, max: 1 } } };
    await activateScene({ map: { ...map, feet: 10, darkness: 0.7, walls: [terrain, { ...terrain, ...far }, { ...terrain, door: 'closed' }, { ...terrain, door: 'open' }, { ...terrain, ...far, door: 'locked' }], lights: [light, ...map.lights] } }, from(GOBLIN));
    expect(create.scene.mock.calls[0]?.[0]).toMatchObject({ environment: { darknessLevel: 0.7, globalLight: { enabled: false } } });
    const { walls, lights } = create.scene.mock.calls[0]?.[0] as { walls: object[]; lights: object[] };
    expect(walls).toEqual([terrain, { ...terrain, ...far }, { ...terrain, door: 1, ds: 0 }, { ...terrain, door: 1, ds: 1 }, { ...terrain, ...far, door: 1, ds: 2 }]);
    // Their ranges are in feet already.
    expect(lights).toEqual([light, { x: 50, y: 60, config: { dim: 40, bright: 20, color: '#ffaa00', alpha: 0.5 } }]);
  });

  it('makes no scene when Foundry does not have the picture', async () => {
    const { create } = stubWorld();
    served(false);
    await expect(activateScene({ map }, from(GOBLIN))).rejects.toThrow(/FOUNDRY_DATA_PATH/);
    expect(create.scene).not.toHaveBeenCalled();
  });
});
