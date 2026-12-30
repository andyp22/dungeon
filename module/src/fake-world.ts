import { ABILITIES, SKILLS } from '@dungeon/shared';
import { vi } from 'vitest';

export const DM = 'dmUser0000000001';
export const PLAYER = 'player0000000001';
const MODULE = 'claude-dungeon-master';

let count = 0;
const newId = (kind: string) => `${kind}${String(++count).padStart(16 - kind.length, '0')}`;
/** Foundry's answers take a while, and only then are documents changed. */
const later = <Value>(value: () => Value) => new Promise<Value>((resolve) => setTimeout(() => resolve(value()), 1));

/** Changes a document as `update` does, where a key can be a path. */
function setPaths(document: object, changes: Record<string, unknown>) {
  for (const [path, value] of Object.entries(changes)) {
    const keys = path.split('.');
    const last = keys.pop() ?? '';
    const at = keys.reduce<Record<string, unknown>>((inner, key) => (inner[key] ??= {}) as Record<string, unknown>, document as Record<string, unknown>);
    at[last] = value;
  }
}

type Collection<Item> = FoundryCollection<Item> & { set(id: string, item: Item): unknown };
/** Goes through its documents, and not through pairs as a map does. */
export function collection<Item extends { id: string }>(items: Item[] = []): Collection<Item> {
  const map = new Map(items.map((item) => [item.id, item]));
  return Object.assign(map, { [Symbol.iterator]: () => map.values() });
}

export function makeItem(changes: Record<string, unknown> = {}, system: Record<string, unknown> = {}) {
  return { id: newId('item'), name: 'Rope', type: 'loot', system: { quantity: 1, ...system }, ...changes } as unknown as FoundryItem;
}

/** An actor with the shape of dnd5e 5.2.5, as far as the module uses it. */
export function makeActor(changes: Partial<Record<keyof FoundryActor, unknown>> & { hp?: number; ac?: number } = {}) {
  const { hp = 7, ac = 15, items = [], ...rest } = changes;
  const statuses = new Set<string>();
  const actor = {
    id: newId('actor'),
    name: 'Goblin',
    type: 'npc',
    hasPlayerOwner: false,
    flags: {} as FoundryFlags,
    _stats: {},
    statuses,
    token: null,
    items: collection(items as FoundryItem[]),
    system: {
      abilities: Object.fromEntries(ABILITIES.map((key) => [key, { value: 14, mod: 2, save: { value: 2 } }])),
      skills: Object.fromEntries(SKILLS.map((key) => [key, { total: 2, passive: 12 }])),
      attributes: {
        hp: { value: hp, max: hp, temp: null as number | null, effectiveMax: hp }, ac: { value: ac }, movement: { walk: 30 }, exhaustion: 0, inspiration: false,
        death: { success: 0, failure: 0 },
      },
      details: { level: 1, xp: { value: 50 }, race: null },
      traits: { ci: { value: new Set<string>() } },
      spells: {},
      currency: {},
    },
    testUserPermission: (user: { id: string; isGM: boolean }) => user.isGM || (user.id === PLAYER && !!actor.hasPlayerOwner),
    update: vi.fn((data: Record<string, unknown>) =>
      later(() => setPaths(actor, data)),
    ),
    delete: vi.fn(() => later(() => void (game.actors as unknown as Map<string, unknown>).delete(actor.id))),
    calculateDamage: vi.fn((parts: { value: number; type: string }[]) => ({
      amount: parts.reduce((sum, { value, type }) => sum + (type === 'healing' ? -value : value), 0), temp: 0,
    })),
    applyDamage: vi.fn((parts: { value: number; type: string }[]) =>
      later(() => {
        const points = actor.system.attributes.hp;
        const { amount } = actor.calculateDamage(parts);
        points.value = Math.max(0, Math.min(points.max, points.value - amount));
      }),
    ),
    toggleStatusEffect: vi.fn((status: string, { active }: { active: boolean }) => later(() => void (active ? statuses.add(status) : statuses.delete(status)))),
    endConcentration: vi.fn(() => later(() => void statuses.delete('concentrating'))),
    updateEmbeddedDocuments: vi.fn((_type: string, updates: ({ _id: string } & Record<string, unknown>)[]) =>
      later(() => {
        for (const { _id, ...changed } of updates) {
          const item = actor.items.get(_id);
          if (item && 'system.quantity' in changed) item.system.quantity = changed['system.quantity'] as number;
        }
        return [];
      }),
    ),
    getTokenDocument: vi.fn(() => Promise.resolve({ toObject: () => ({ actorId: actor.id, name: actor.name, width: (actor as { prototypeToken?: { width?: number } }).prototypeToken?.width ?? 1, height: (actor as { prototypeToken?: { width?: number } }).prototypeToken?.width ?? 1, actorLink: actor.type === 'character' }) })),
    getInitiativeRoll: vi.fn(() => fakeRoll('1d20 + 2', 12)),
    rollSavingThrow: vi.fn(() => Promise.resolve([fakeRoll('1d20 + 2', 12)])),
    rollAbilityCheck: vi.fn(() => Promise.resolve([fakeRoll('1d20 + 2', 12)])),
    longRest: vi.fn(() => Promise.resolve()),
    shortRest: vi.fn(() => Promise.resolve()),
    rollSkill: vi.fn(() => Promise.resolve([fakeRoll('1d20 + 2', 12)])),
    rollDeathSave: vi.fn(() => Promise.resolve([fakeRoll('1d20', 12)])),
    createEmbeddedDocuments: vi.fn(() => Promise.resolve([])),
    rollToolCheck: vi.fn(() => Promise.resolve([fakeRoll('1d20 + 2', 12)])),
    toObject: () => ({ name: actor.name, type: actor.type, system: {} }),
    ...(rest as object),
  };
  return actor;
}
export type FakeActor = ReturnType<typeof makeActor>;

export function fakeRoll(formula: string, total: number, type?: string) {
  const faces = Number(/d(\d+)/.exec(formula)?.[1] ?? 0);
  const plus = Number(/\+ (\d+)$/.exec(formula)?.[1] ?? 0);
  const roll = {
    formula, total,
    dice: faces ? [{ faces, results: [{ result: total - plus, active: true }] }] : [],
    options: type === undefined ? {} : { type },
    evaluate: () => Promise.resolve(roll),
    toMessage: vi.fn(() => Promise.resolve({ id: 'x' })),
  };
  return roll as unknown as FoundryRoll;
}

function makeWall(data: { c: number[]; door?: number; ds?: number }) {
  const id = newId('wall');
  const wall = { id, door: 0, ds: 0, ...data, toObject: () => ({ door: 0, ds: 0, ...data, _id: id }), update: vi.fn((changed: object) => later(() => void Object.assign(wall, changed))) };
  return wall;
}

/** A square map of 20 by 15 with padding around it, as every new scene has. */
export function makeScene(changes: { name?: string; active?: boolean; blocks?: (from: FoundryPoint, to: FoundryPoint) => boolean; walls?: { c: number[]; door?: number; ds?: number }[]; flags?: FoundryFlags; dimensions?: object; grid?: object } = {}) {
  const { blocks = () => false, walls = [], ...rest } = changes;
  const scene = {
    id: newId('scene'), name: 'Cave', active: true, flags: {} as FoundryFlags, tokens: collection<FoundryToken>(), drawings: collection<{ id: string }>(),
    dimensions: { sceneX: 500, sceneY: 400, sceneWidth: 2_000, sceneHeight: 1_500 },
    grid: { size: 100, distance: 5, isHexagonal: false },
    blocks,
    walls: collection(walls.map((data) => makeWall(data) as unknown as FoundryWall)),
    activate: vi.fn(() =>
      later(() => {
        for (const other of game.scenes) other.active = false;
        scene.active = true;
        Object.assign(canvas, { ready: true, scene });
      }),
    ),
    createEmbeddedDocuments: vi.fn((type: string, data: Record<string, unknown>[], { keepId = false }: { keepId?: boolean } = {}) =>
      later((): unknown[] => data.map(({ _id, ...made }) => {
        const kept = keepId && _id ? { id: _id as string } : {};
        if (type === 'Token') return addToken(scene as unknown as FoundryScene, { ...made, ...kept });
        if (type === 'Wall') {
          const wall = makeWall(made as { c: number[] }) as unknown as FoundryWall;
          (scene.walls).set(wall.id, wall);
          return wall;
        }
        const drawing = { id: newId('drawing'), ...made, ...kept };
        (scene.drawings as Collection<{ id: string }>).set(drawing.id, drawing);
        return drawing;
      }))),
    deleteEmbeddedDocuments: vi.fn((type: string, ids: string[]) => later(() => ids.map((id) => ((type === 'Wall' ? scene.walls : scene.tokens) as unknown as Map<string, unknown>).delete(id)))),
    ...rest,
  };
  return scene;
}

/**
 * A hex map with its hexes in columns, as Foundry has them: 80 pixels apart, the odd ones half a hex
 * lower. It is 10 columns wide and 5 hexes high, and starts at column 5, row 4 of the canvas.
 */
export function hexMap() {
  const corner = ({ i, j }: { i: number; j: number }) => ({ x: j * 80, y: i * 100 + (j % 2) * 50 });
  return {
    dimensions: { sceneX: 400, sceneY: 400, sceneWidth: 800, sceneHeight: 500 },
    grid: {
      size: 100, distance: 3, units: 'miles', isHexagonal: true,
      getOffset: ({ x, y }: FoundryPoint) => {
        const j = Math.floor(x / 80);
        return { i: Math.floor((y - (j % 2) * 50) / 100), j };
      },
      getTopLeftPoint: corner,
      measurePath: vi.fn(() => ({ distance: 12 })),
    },
  };
}

/** An unlinked token has an actor of its own. */
export function addToken(scene: FoundryScene, data: Record<string, unknown>): FoundryToken {
  const base = game.actors.get(data.actorId as string) as unknown as FakeActor;
  const { x = 500, y = 400, ...rest } = data as { x?: number; y?: number };
  const token = {
    id: newId('token'), name: base.name, width: 1, height: 1, hidden: false, disposition: 0, actorLink: false, flags: {}, parent: scene, _source: { x, y },
    move: vi.fn((waypoints: FoundryPoint[]) => later(() => {
      const last = waypoints.at(-1);
      if (last) token._source = { x: last.x, y: last.y };
      return true;
    })),
    update: vi.fn((changed: object) => later(() => setPaths(token, changed as Record<string, unknown>))),
    ...rest,
  } as unknown as FoundryToken & { actor: unknown };
  token.actor = token.actorLink
    ? base
    : makeActor({ id: base.id, type: base.type, flags: base.flags, hasPlayerOwner: base.hasPlayerOwner, name: token.name, hp: base.system.attributes.hp.max, ac: base.system.attributes.ac.value, items: [...base.items], token });
  (scene.tokens as Collection<FoundryToken>).set(token.id, token);
  return token;
}

/** Foundry's globals with the shapes of 13.351. */
export function stubWorld({ actors = [], scenes = [] }: { actors?: FakeActor[]; scenes?: ReturnType<typeof makeScene>[] } = {}) {
  const combats: FoundryCombat[] = [];
  const hooks = new Map<string, ((...args: never[]) => void)[]>();
  const settings = new Map<string, unknown>([['dnd5e.levelingMode', 'xp']]);

  function makeCombat(data: { combatants: { actorId?: string; tokenId?: string; sceneId?: string; name?: string; initiative?: number }[]; flags?: FoundryFlags; active?: boolean }) {
    const turns = data.combatants.map(({ actorId, tokenId, sceneId, name, initiative }) => {
      const token = (sceneId && tokenId && game.scenes.get(sceneId)?.tokens.get(tokenId)) || null;
      const actor = () => (token ? token.actor : (game.actors.get(actorId ?? '') ?? null));
      return {
        id: newId('combatant'), name: name ?? token?.name ?? actor()?.name ?? '', initiative: initiative ?? null, token, defeated: false,
        get actor() { return actor(); },
        get isDefeated() { return this.defeated || !!actor()?.statuses.has('dead'); },
      };
    }).sort((a, b) => (b.initiative ?? -Infinity) - (a.initiative ?? -Infinity));
    const combat: FoundryCombat = {
      id: newId('combat'), active: data.active ?? false, round: 0, turn: null, turns, flags: data.flags ?? {},
      get started() { return this.round > 0; },
      get combatant() { return this.turn === null ? null : this.turns[this.turn]; },
      startCombat: vi.fn(() => combat.update({ round: 1, turn: 0 }, { direction: 1, worldTime: { delta: 0 } })),
      getTimeDelta: () => 6,
      update: vi.fn((changes: object) => later(() => {
        Object.assign(combat, changes);
        call('updateCombat');
      })),
      delete: vi.fn(() => later(() => {
        combats.splice(combats.indexOf(combat), 1);
        call('deleteCombat');
      })),
    };
    combats.push(combat);
    return combat;
  }
  const call = (name: string, ...args: unknown[]) => {
    for (const run of hooks.get(name) ?? []) run(...(args as never[]));
  };

  const actorMap = collection(actors as unknown as (FoundryActor & { id: string })[]);
  const sceneMap = collection(scenes as unknown as FoundryScene[]);
  const fromCompendium = (document: { name?: string; uuid?: string; toObject(): object }) => ({ ...document.toObject(), _stats: { compendiumSource: document.uuid }, ownership: { default: 0 } });
  vi.stubGlobal('Hooks', { on: (name: string, run: () => void) => hooks.set(name, [...(hooks.get(name) ?? []), run]), callAll: call });
  vi.stubGlobal('game', {
    user: { id: DM, name: 'Dungeon Master', isGM: true },
    users: [{ id: DM, name: 'Dungeon Master', isGM: true }, { id: PLAYER, name: 'Ann', isGM: false }],
    actors: Object.assign(actorMap, { fromCompendium }),
    scenes: Object.defineProperty(Object.assign(sceneMap, { fromCompendium }), 'active', { get: () => [...sceneMap].find(({ active }) => active) ?? null }),
    combats,
    settings: { get: (namespace: string, key: string) => settings.get(`${namespace}.${key}`) },
    messages: [],
  });
  vi.stubGlobal('CONFIG', {
    Canvas: { polygonBackends: Object.fromEntries(['move', 'sight'].map((type) => [type, { testCollision: (from: FoundryPoint, to: FoundryPoint) => (canvas.scene as unknown as ReturnType<typeof makeScene>).blocks(from, to) }])) },
    sounds: { notification: 'n' },
    DND5E: { abilities: {}, skills: {}, tools: {} },
  });
  vi.stubGlobal('canvas', { ready: true, scene: scenes.find(({ active }) => active) ?? null });
  vi.stubGlobal('foundry', { utils: { randomID: () => newId('random') } });
  const create = {
    combat: vi.fn((data: Parameters<typeof makeCombat>[0]) => later(() => makeCombat(data))),
    actors: vi.fn((data: Record<string, unknown>[], { keepId = false }: { keepId?: boolean } = {}) => later(() => data.map((one) => {
      const { hp, _id, ...rest } = one as { hp?: number; _id?: string };
      const actor = makeActor({ ...rest, ...(keepId && _id && { id: _id }), ...(hp && { hp }), system: undefined });
      (actor as { system: unknown }).system = makeActor({ hp: hp ?? 7 }).system;
      (actorMap as unknown as Map<string, unknown>).set(actor.id, actor);
      return actor;
    }))),
    scene: vi.fn((data: Record<string, unknown>) => later(() => {
      const scene = makeScene({ active: false, ...data });
      (sceneMap as unknown as Map<string, unknown>).set(scene.id, scene);
      return scene;
    })),
  };
  vi.stubGlobal('Combat', { implementation: { create: create.combat } });
  vi.stubGlobal('Actor', { implementation: { create: create.actors } });
  vi.stubGlobal('Scene', { implementation: { create: create.scene } });
  return { hooks, call, combats, create, settings };
}

/** What a compendium gives. */
export const compendiumDocument = (name: string, data: object, uuid = `Compendium.a.b.Actor.${newId('entry')}`) =>
  ({ name, uuid, toObject: () => structuredClone({ _id: 'x', name, ...data }) }) as unknown as FoundryDocument & { uuid: string };

export const companionFlags = { [MODULE]: { companion: true } };
