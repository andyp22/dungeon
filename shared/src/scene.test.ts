import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, creatureIdSchema, parseCommand, parseModuleMessage } from './index';

const ACTOR = 'actor00000000001';
const TOKEN = 'scene00000000001.token00000000001';
const accepts = (name: string, args: unknown) => parseCommand({ type: 'command', id: 'c1', name, args }).ok;
const reads = (message: object) => parseModuleMessage(JSON.stringify(message)).ok;

it('has a protocol of its own', () => {
  expect(PROTOCOL_VERSION).toBe(13);
});

it.each([[ACTOR, true], [TOKEN, true], ['Goblin', false], [`${TOKEN}.${ACTOR}`, false], [`${ACTOR}.`, false]])('whether %s names a creature: %s', (id, valid) => {
  expect(creatureIdSchema.safeParse(id).success).toBe(valid);
});

describe('the commands of a scene and a fight', () => {
  it.each([
    ['apply_damage', { actorId: TOKEN, parts: [{ amount: 3, type: 'fire' }], magical: false }],
    ['set_condition', { actorId: TOKEN, condition: 'concentrating', active: false }],
    ['read_scene', {}],
    ['read_creature', { creatureId: TOKEN, page: 1 }],
    ['activate_scene', { sceneId: 'scene00000000001' }],
    ['activate_scene', { entry: 'Compendium.a.b.Scene.abcdefghij123456' }],
    ['spawn', { entry: 'Compendium.a.b.Actor.abcdefghij123456', count: 3, at: { col: 4, row: 2 }, disposition: 'hostile', onMap: true }],
    ['spawn', { creatureId: ACTOR, count: 1, disposition: 'friendly', onMap: true }],
    ['create_companion', { entry: 'Compendium.a.b.Actor.abcdefghij123456', name: 'Mira' }],
    ['move_token', { creatureId: TOKEN, path: [{ col: 1, row: 0 }] }],
    ['reveal_door', { sceneId: 'scene00000000001', doorId: 'wall000000000001' }],
    ['reveal_door', { sceneId: 'scene00000000001', open: [[100, 0, 100, 50], [110, 0, 110, 50]], add: [[100, 0, 110, 0]], door: [105, 0, 105, 50] }],
    ['unlock_door', { sceneId: 'scene00000000001', doorId: 'wall000000000001' }],
    ['reveal_label', { sceneId: 'scene00000000001', labelId: 'label00000000001' }],
    ['start_combat', { fighters: [{ creatureId: ACTOR, initiative: 14 }, { creatureId: TOKEN }], surprised: [TOKEN] }],
    ['next_turn', { fightId: 'fight00000000001', round: 1, combatant: 'combatant0000001' }],
    ['end_combat', { fightId: 'fight00000000001' }],
    ['remove_monsters', { keep: ['Goblin 2', TOKEN] }],
    ['use_item', { creatureId: TOKEN, item: 'Scimitar', targets: [ACTOR], advantage: 'normal', roll: true }],
    ['use_item', { creatureId: ACTOR, item: 'Fire Bolt', activity: 'attack', targets: [], slotLevel: 2, mode: 'thrown', advantage: 'normal', bonus: '1d4', roll: false }],
    ['roll_for', { creatureId: TOKEN, roll: { kind: 'save', ability: 'dex' }, advantage: 'normal' }],
  ])('%s takes %o', (name, args) => {
    expect(accepts(name, args)).toBe(true);
  });

  it.each([
    ['a scene that is neither here nor in a compendium', 'activate_scene', {}],
    ['a creature from two places', 'spawn', { entry: 'x', creatureId: ACTOR, count: 1, disposition: 'hostile', onMap: true }],
    ['a crowd', 'spawn', { entry: 'x', count: 500, disposition: 'hostile', onMap: true }],
    ['a square off the map', 'move_token', { creatureId: TOKEN, path: [{ col: -1, row: 0 }] }],
    ['a move to nowhere', 'move_token', { creatureId: TOKEN, path: [] }],
    ['a fight without fighters', 'start_combat', { fighters: [], surprised: [] }],
    ['a tenth level slot', 'use_item', { creatureId: TOKEN, item: 'Wish', targets: [], slotLevel: 10, advantage: 'normal', roll: true }],
    ['plain dice for a creature', 'roll_for', { creatureId: TOKEN, roll: { kind: 'dice', formula: '1d4' }, advantage: 'normal' }],
  ])('%s is refused', (_case, name, args) => {
    expect(accepts(name, args)).toBe(false);
  });

  it.each([
    { kind: 'initiative' },
    { kind: 'attack', item: 'item000000000001', activity: 'attack0000000001', mode: 'twoHanded' },
    { kind: 'damage', item: 'item000000000001', activity: 'attack0000000001', critical: true, scaling: 2 },
  ])('a card can ask for %o', (roll) => {
    expect(accepts('post_roll_request', { requestId: 'r', actorId: ACTOR, roll, advantage: 'normal' })).toBe(true);
  });
});

const fight = {
  id: 'fight00000000001', round: 1, turn: 'combatant0000001',
  order: [{ combatant: 'combatant0000001', creature: ACTOR, name: 'Tordek', kind: 'player', initiative: 14, canAct: true, defeated: false }],
};
const roll = { formula: '1d8 + 3', total: 8, dice: [{ faces: 8, results: [{ result: 5, active: true }] }], type: 'slashing' };
const action = {
  type: 'action', messageId: 'message000000001', author: { userId: 'player0000000001', name: 'Ann', isGm: false },
  creature: { id: ACTOR, name: 'Tordek' }, private: false,
};

describe('what the module tells of a fight', () => {
  it.each([
    ['a fight', { type: 'fight', fight }],
    ['no fight', { type: 'fight', fight: null }],
    ['an item used that took a slot', { ...action, action: { kind: 'use', item: 'Fire Bolt', activity: 'attack', spellLevel: 1, targets: [], spent: true, cards: ['turn-1-1'] } }],
    ['an item used', { ...action, action: { kind: 'use', item: 'Longsword', activity: 'attack', spellLevel: null, targets: [{ id: TOKEN, name: 'Goblin', ac: 15 }] } }],
    ['a roll', { ...action, action: { kind: 'roll', roll: 'damage', item: 'Longsword', rolls: [roll], targets: [] } }],
    ['a roll with what the sheet was asked for', { ...action, action: { kind: 'roll', roll: 'attack', item: 'Longsword', rolls: [roll], targets: [], sheet: { itemId: 'item000000000001', activityId: 'dnd5eactivity000', mode: 'twoHanded', twoHanded: true, critical: true }, cards: ['turn-1-1'] } }],
    ['a move', { ...action, action: { kind: 'move', from: { col: 1, row: 1 }, to: { col: 3, row: 1 }, feet: 10 } }],
    ['hit points', { ...action, action: { kind: 'hp', before: { value: 9, temp: 0 }, after: { value: 4, temp: 0 } } }],
  ])('%s is read', (_case, message) => {
    expect(reads(message)).toBe(true);
  });

  it.each([[{}, true], [{ because: 'advantage' }, true], [{ because: 'the king is a traitor' }, false]])('a reminder with %o is taken: %s', (args, valid) => {
    expect(accepts('remind_roll', { requestId: 'r', ...args })).toBe(valid);
  });

  it('refuses a roll no honest dice give', () => {
    const forged = { ...roll, dice: [{ faces: 8, results: [{ result: 80, active: true }] }] };
    expect(reads({ ...action, action: { kind: 'roll', roll: 'damage', item: null, rolls: [forged], targets: [] } })).toBe(false);
  });
});

it('has a door revealed by its id or by what to do to the walls, and not by both or neither', () => {
  const [sceneId, doorId, door] = ['scene00000000001', 'wall000000000001', [1, 2, 3, 4]];
  const way = { open: [door], add: [], door };
  expect(accepts('reveal_door', { sceneId, ...way })).toBe(true);
  for (const args of [{ sceneId }, { sceneId, doorId, ...way }, { sceneId, door }, { sceneId, ...way, open: [] }, { sceneId, ...way, door: [1, 2, 3] }, { sceneId, ...way, add: [[1, 2, 3, 0.5]] }]) expect(accepts('reveal_door', args)).toBe(false);
});

describe('a map of the library to make a scene of', () => {
  const map = {
    file: `${'0a'.repeat(16)}.png`, width: 2_000, height: 1_500, gridSize: 100, lit: false,
    walls: [{ c: [0, 0, 100, 0], kind: 'wall' }, { c: [100, 0, 200, 0], kind: 'door' }],
    lights: [{ x: 50, y: 50, range: 4, color: '#ffaa00', alpha: 0.5 }],
  };
  const parse = (changes: object) => parseCommand({ type: 'command', id: 'c1', name: 'activate_scene', args: { map: { ...map, ...changes } } });

  it('is accepted', () => {
    expect(parse({})).toMatchObject({ ok: true, command: { args: { map } } });
  });

  it.each([
    ['a file name of the user', { file: 'Crypt of the traitor.png' }],
    ['a path', { file: `../${'0a'.repeat(16)}.png` }],
    ['an address elsewhere', { file: 'https://example.com/a.png' }],
    ['a kind of file that is no picture', { file: `${'0a'.repeat(16)}.svg` }],
    ['a grid too fine for Foundry', { gridSize: 10 }],
    ['more walls than any map has', { walls: Array.from({ length: 20_001 }, () => map.walls[0]) }],
    ['a wall that is not whole pixels', { walls: [{ c: [0, 0, 0.5, 0], kind: 'wall' }] }],
    ['words', { name: 'The traitor' }],
  ])('is refused with %s', (_case, changes) => {
    expect(parse(changes).ok).toBe(false);
  });
});
