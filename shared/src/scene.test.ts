import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, creatureIdSchema, parseCommand, parseModuleMessage } from './index';

const ACTOR = 'actor00000000001';
const TOKEN = 'scene00000000001.token00000000001';
const accepts = (name: string, args: unknown) => parseCommand({ type: 'command', id: 'c1', name, args }).ok;
const reads = (message: object) => parseModuleMessage(JSON.stringify(message)).ok;

it('has a protocol of its own', () => {
  expect(PROTOCOL_VERSION).toBe(16);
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
  // One that is there knows itself whether it is locked.
  expect(accepts('reveal_door', { sceneId, ...way, locked: true })).toBe(true);
  expect(accepts('reveal_door', { sceneId, doorId, locked: true })).toBe(false);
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

  const c = [0, 0, 100, 0];
  const terrain = { c, move: 20, sight: 10, light: 10, sound: 0 };
  const window = { c, move: 20, sight: 30, light: 40, sound: 20, dir: 1, threshold: { light: 10, sight: 2.5, sound: null, attenuation: true } };
  const torch = {
    x: 50, y: 60, rotation: 90, walls: true, vision: false,
    config: {
      dim: 40, bright: 20.5, angle: 57, alpha: 0.4, color: null, coloration: 10, luminosity: 0.5, attenuation: 0.5, saturation: -1, contrast: 1, shadows: 0, negative: false, priority: 0,
      animation: { type: 'torch', speed: 0, intensity: 1, reverse: false }, darkness: { min: 0.2, max: 1 },
    },
  };

  it.each<[string, object]>([
    ['walls with settings of their own', { walls: [terrain, window, { ...window, door: 'closed' }, { ...terrain, door: 'open' }, { ...terrain, door: 'locked' }, map.walls[0]] }],
    ['lights with settings of their own', { lights: [torch, { x: 1, y: 2, config: { dim: 10, bright: 0, animation: { type: null } } }, map.lights[0]] }],
    ['a darkness', { darkness: 0.6 }],
  ])('may have %s', (_case, changes) => {
    expect(parse(changes)).toMatchObject({ ok: true, command: { args: { map: { ...map, ...changes } } } });
  });

  const named = (extension: string) => `${'0b'.repeat(16)}.${extension}`;
  const tile = { file: named('webp'), x: -20, y: 30, width: 200, height: 100 };
  const roof = {
    ...tile, file: named('webm'), rotation: 359.5, elevation: 20, sort: 3, alpha: 0.9,
    texture: { scaleX: -1, scaleY: 1.5, anchorX: 0.5, anchorY: 0.5, offsetX: 3, offsetY: -3, fit: 'contain', tint: '#ffaa00', alphaThreshold: 0.75 },
    occlusion: { mode: 4, alpha: 0.2 }, restrictions: { light: true, weather: false }, video: { loop: true, autoplay: false, volume: 0.5 },
  };
  const sound = { file: named('ogg'), x: 100, y: 200, radius: 30.5, volume: 0.5 };
  const stream = {
    ...sound, file: named('opus'), easing: false, walls: true, repeat: true, darkness: { min: 0.2, max: 1 },
    effects: { base: { type: 'lowpass', intensity: 1 }, muffled: { type: 'reverb', intensity: 10 } },
  };

  it('may have tiles and sounds with their settings', () => {
    const changes = { tiles: [tile, roof, ...['png', 'jpg', 'svg', 'gif', 'avif', 'mp4'].map((kind) => ({ ...tile, file: named(kind) }))], sounds: [sound, stream, ...['mp3', 'wav', 'flac', 'm4a', 'webm'].map((kind) => ({ ...sound, file: named(kind) }))] };
    expect(parse(changes)).toMatchObject({ ok: true, command: { args: { map: { ...map, ...changes } } } });
  });

  it.each<[string, object]>([
    ['a name', { ...tile, name: 'The trapdoor' }],
    ['what modules keep on it', { ...tile, flags: {} }],
    ['the file name of the user', { ...tile, file: 'trapdoor.webp' }],
    ['a path', { ...tile, file: `../${named('webp')}` }],
    ['an address elsewhere', { ...tile, file: `https://example.com/${named('webp')}` }],
    ['a sound as its picture', { ...tile, file: named('ogg') }],
    ['words in its texture', { ...tile, texture: { src: 'trapdoor.webp' } }],
    ['a way to fit that Foundry does not have', { ...tile, texture: { fit: 'the traitor' } }],
    ['a way to fade that Foundry does not have', { ...tile, occlusion: { mode: 2, alpha: 0 } }],
    ['no size', { ...tile, width: 0 }],
    ['no end to its size', { ...tile, width: 1_000_000 }],
  ])('is refused when a tile has %s', (_case, wrong) => {
    expect(parse({ tiles: [wrong] }).ok).toBe(false);
  });

  it.each<[string, object]>([
    ['a name', { ...sound, name: 'The ambush' }],
    ['the path of the user', { ...sound, path: 'sounds/ambush.ogg' }],
    ['a picture as its file', { ...sound, file: named('png') }],
    ['an effect that Foundry does not have', { ...sound, effects: { base: { type: 'the ambush', intensity: 5 } } }],
    ['a darkness the wrong way round', { ...sound, darkness: { min: 1, max: 0 } }],
    ['a radius without end', { ...sound, radius: 100_000 }],
  ])('is refused when a sound has %s', (_case, wrong) => {
    expect(parse({ sounds: [wrong] }).ok).toBe(false);
  });

  it('is refused with more tiles or sounds than a map can have', () => {
    const many = (count: number, of: object) => Array.from({ length: count }, () => of);
    expect(parse({ tiles: many(500, tile), sounds: many(200, sound) }).ok).toBe(true);
    expect(parse({ tiles: many(501, tile) }).ok).toBe(false);
    expect(parse({ sounds: many(201, sound) }).ok).toBe(false);
  });

  it.each<[string, object]>([
    ['a kind as well', { ...terrain, kind: 'wall' }],
    ['a movement that Foundry does not have', { ...terrain, move: 10 }],
    ['a sight that Foundry does not have', { ...terrain, sight: 15 }],
    ['not all that it stops', { c, move: 20, sight: 10, light: 10 }],
    ['a direction that Foundry does not have', { ...terrain, dir: 3 }],
    ['a distance of nothing', { ...window, threshold: { ...window.threshold, sight: 0 } }],
    ['a secret door, which players would be sent', { ...terrain, door: 'secret' }],
    ['a sound', { ...terrain, doorSound: 'woodBasic' }],
    ['a picture for its door', { ...terrain, animation: { texture: 'traitor.webp' } }],
    ['notes', { ...terrain, flags: { x: 'traitor' } }],
  ])('has no wall with %s', (_case, wall) => {
    expect(parse({ walls: [wall] }).ok).toBe(false);
  });

  it.each<[string, object]>([
    ['a range as well', { ...torch, range: 4 }],
    ['that it is hidden', { ...torch, hidden: true }],
    ['notes', { ...torch, flags: {} }],
    ['words for an animation', { ...torch, config: { ...torch.config, animation: { type: 'the traitor' } } }],
    ['a long word for an animation', { ...torch, config: { ...torch.config, animation: { type: 'a'.repeat(21) } } }],
    ['a speed that Foundry does not have', { ...torch, config: { ...torch.config, animation: { type: 'torch', speed: 11 } } }],
    ['a colour in words', { ...torch, config: { ...torch.config, color: 'traitor' } }],
    ['a range below nothing', { ...torch, config: { ...torch.config, dim: -5 } }],
    ['a range without end', { ...torch, config: { ...torch.config, bright: 1e9 } }],
    ['a darkness that ends before it begins', { ...torch, config: { ...torch.config, darkness: { min: 0.7, max: 0.2 } } }],
    ['another setting', { ...torch, config: { ...torch.config, note: 1 } }],
  ])('has no light with %s', (_case, light) => {
    expect(parse({ lights: [light] }).ok).toBe(false);
  });

  it.each([-0.1, 1.1, '0.5'])('has no darkness of %o', (darkness) => {
    expect(parse({ darkness }).ok).toBe(false);
  });
});
