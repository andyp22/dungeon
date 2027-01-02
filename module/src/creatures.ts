import {
  type CommandData, type Creature, type CreatureKind, type Fight, type Fighter, type HpChange, LIMITS, MODULE_ID, clip, creatureSchema, mapFileSchema, wallPlaceSchema, fightSchema,
} from '@dungeon/shared';
import { Rejection } from './rejection';

/** Checked against 13.351 and `dnd5e` 5.2.5. */

export const named = (name: unknown) => clip(typeof name === 'string' ? name : '', LIMITS.name);
export const flagOf = (document: { flags?: FoundryFlags }, key: string): unknown => document.flags?.[MODULE_ID]?.[key];

/** Who plays an actor. The mark of a companion counts even if a player owns it as well. */
export function kindOf(actor: FoundryActor): CreatureKind {
  if (flagOf(actor, 'companion') === true) return 'companion';
  return actor.type === 'character' && actor.hasPlayerOwner ? 'player' : 'other';
}
export const inParty = (actor: FoundryActor) => kindOf(actor) !== 'other';

/** Statuses that leave nothing to do on a turn. */
const UNABLE = ['dead', 'incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'];
const canAct = (actor: FoundryActor) => actor.system.attributes.hp.value > 0 && !UNABLE.some((status) => actor.statuses.has(status));

/**
 * Whether the DM made it. A copy that the user makes, of it or of the whole scene, has its flags
 * too, but not its id.
 */
export const isOwnActor = (actor: FoundryActor) => flagOf(actor, 'own') === actor.id;
export const isOwnToken = (token: FoundryToken) => flagOf(token, 'own') === `${token.parent.id}.${token.id}`;

/** Made without a map, and has yet to fight. */
const waitsWithoutMap = (actor: FoundryActor) => flagOf(actor, 'spawn') !== undefined && flagOf(actor, 'companion') === undefined && flagOf(actor, 'fought') === undefined;
/** Has fought without a map, and stays, dead or alive, until the DM removes it: there may be something to find on it. */
const leftWithoutMap = (actor: FoundryActor) => flagOf(actor, 'spawn') !== undefined && flagOf(actor, 'companion') === undefined && flagOf(actor, 'fought') !== undefined && isOwnActor(actor);

export const activeScene = (): FoundryScene | null => game.scenes.active ?? null;

/** An unlinked token has hit points of its own, so it is not known by its actor. */
export const tokenCreatureId = (token: FoundryToken) => (token.actorLink && token.actorId ? token.actorId : `${token.parent.id}.${token.id}`);

/** Turns pixels into squares and back. Rows and columns of a hex map count from the same corner. */
export function squares({ grid, dimensions: { sceneX, sceneY, sceneWidth, sceneHeight } }: FoundryScene) {
  const corner = grid.isHexagonal ? grid.getOffset({ x: sceneX + grid.size / 2, y: sceneY + grid.size / 2 }) : { i: 0, j: 0 };
  // Hexes overlap, so more of them fit than the size of one says. The last is at the far corner.
  const last = grid.isHexagonal ? grid.getOffset({ x: sceneX + sceneWidth - 1, y: sceneY + sceneHeight - 1 }) : null;
  return {
    columns: last ? last.j - corner.j + 1 : Math.round(sceneWidth / grid.size),
    rows: last ? last.i - corner.i + 1 : Math.round(sceneHeight / grid.size),
    /** As Foundry knows a square, for its own measurements. */
    offset: ({ col, row }: { col: number; row: number }) => ({ i: row + corner.i, j: col + corner.j }),
    at({ x, y }: FoundryPoint) {
      if (!grid.isHexagonal) return { col: Math.round((x - sceneX) / grid.size), row: Math.round((y - sceneY) / grid.size) };
      const { i, j } = grid.getOffset({ x: x + grid.size / 2, y: y + grid.size / 2 });
      return { col: j - corner.j, row: i - corner.i };
    },
    /** The square a point lies in, and not the one a token there would stand on. */
    under({ x, y }: FoundryPoint) {
      if (!grid.isHexagonal) return { col: Math.floor((x - sceneX) / grid.size), row: Math.floor((y - sceneY) / grid.size) };
      const { i, j } = grid.getOffset({ x, y });
      return { col: j - corner.j, row: i - corner.i };
    },
    point({ col, row }: { col: number; row: number }): FoundryPoint {
      if (!grid.isHexagonal) return { x: sceneX + col * grid.size, y: sceneY + row * grid.size };
      const { x, y } = grid.getTopLeftPoint({ i: row + corner.i, j: col + corner.j });
      return { x, y };
    },
  };
}
export const unitsOf = ({ grid: { units } }: FoundryScene) => (!units || /^(ft|feet|foot)\.?$/i.test(units) ? 'ft' : named(units));

/** Which of the columns or rows of a hex map are shifted, without which its squares say little. */
function lie(scene: FoundryScene) {
  const map = squares(scene);
  const [first, right, below] = [map.point({ col: 0, row: 0 }), map.point({ col: 1, row: 0 }), map.point({ col: 0, row: 1 })];
  return right.y === first.y
    ? `in rows; those with an ${below.x > first.x ? 'odd' : 'even'} row sit half a hex further right`
    : `in columns; those with an ${right.y > first.y ? 'odd' : 'even'} col sit half a hex lower`;
}
/** `token.x` follows the animation, so the source is read. */
export const placeOf = (token: FoundryToken) => squares(token.parent).at(token._source);

/** `CONST.WALL_DOOR_TYPES` */
export const DOOR = 1;
export const SECRET_DOOR = 2;
/** `CONST.WALL_DOOR_STATES` */
export const CLOSED = 0;
export const OPEN = 1;
export const LOCKED = 2;
/** A square that touches the middle of a wall. */
export function besideWall(scene: FoundryScene, { c: [fromX = 0, fromY = 0, toX = 0, toY = 0] }: Pick<FoundryWall, 'c'>) {
  return squares(scene).under({ x: (fromX + toX) / 2, y: (fromY + toY) / 2 });
}
const doorsThat = (scene: FoundryScene, which: (wall: FoundryWall) => boolean) =>
  [...scene.walls].filter(which).slice(0, LIMITS.creatures).map((wall) => ({ id: wall.id, at: besideWall(scene, wall) }));

/** Where the doors are that everyone sees. */
const doorPlaces = (scene: FoundryScene) =>
  [...scene.walls].filter(({ door }) => door === DOOR).map(({ c }) => wallPlaceSchema.safeParse(c).data).filter((place) => place !== undefined).slice(0, LIMITS.doors);

const DISPOSITIONS: Record<number, Creature['disposition']> = { [-2]: 'secret', [-1]: 'hostile', 0: 'neutral', 1: 'friendly' };

function creature(id: string, actor: FoundryActor, token: FoundryToken | null): Creature {
  const { hp, ac, movement } = actor.system.attributes;
  return creatureSchema.parse({
    id,
    name: named(token?.name ?? actor.name),
    kind: kindOf(actor),
    hp: { value: hp.value, max: hp.effectiveMax, temp: hp.temp ?? 0 },
    ac: ac.value ?? null,
    speed: movement?.walk ?? null,
    conditions: [...actor.statuses].slice(0, 40).map(named),
    canAct: canAct(actor),
    at: token && placeOf(token),
    size: token?.width ?? 1,
    disposition: token ? (DISPOSITIONS[token.disposition] ?? 'neutral') : inParty(actor) ? 'friendly' : 'neutral',
    hidden: token?.hidden ?? false,
  });
}

export const startedCombat = (): FoundryCombat | undefined => {
  const started = [...game.combats].filter((combat) => combat.started);
  return started.find(({ active }) => active) ?? started[0];
};

const combatantCreature = ({ token, actor }: FoundryCombatant) => (token ? tokenCreatureId(token) : (actor?.id ?? null));

/** The fight that is under way, or null. */
export function readFight(): Fight | null {
  const combat = startedCombat();
  if (!combat) return null;
  const surprised = flagOf(combat, 'surprised');
  const unready = combat.round === 1 && Array.isArray(surprised) ? surprised : [];
  const order = combat.turns.slice(0, LIMITS.fighters).map((combatant): Fighter => {
    const { id, name, initiative } = combatant;
    // One that cannot be read must not hide the fight.
    try {
      const { actor, isDefeated } = combatant;
      const creatureId = combatantCreature(combatant);
      return {
        combatant: id, creature: creatureId, name: named(name), kind: actor ? kindOf(actor) : 'other', initiative: initiative ?? null,
        canAct: !!actor && canAct(actor) && !isDefeated && !unready.includes(creatureId), defeated: isDefeated,
      };
    } catch {
      return { combatant: id, creature: null, name: named(name), kind: 'other', initiative: null, canAct: false, defeated: false };
    }
  });
  const parsed = fightSchema.safeParse({ id: combat.id, round: combat.round, turn: combat.combatant?.id ?? null, order });
  return parsed.success ? parsed.data : null;
}

/** A map without a scale. It is only to look at. */
export const isPicture = (scene: FoundryScene | null) => scene !== null && flagOf(scene, 'picture') === true;

/** Nobody can stand, move or fight where nothing says how far it is. */
export function forPlay(scene: FoundryScene | null) {
  if (isPicture(scene)) throw new Rejection('This map is only to look at: it has no squares, so nobody stands, moves or fights on it. Show another map, or draw one');
}

/** Everyone a command can name: the party, the tokens on the scene, who else is in the fight, and who waits for one without a map or is left from it. */
export function readScene(): CommandData<'read_scene'> {
  const scene = activeScene();
  const tokens = [...(scene?.tokens ?? [])];
  const everyone = new Map<string, { actor: FoundryActor; token: FoundryToken | null }>();
  for (const actor of game.actors) if (inParty(actor)) everyone.set(actor.id, { actor, token: tokens.find((token) => token.actorLink && token.actorId === actor.id) ?? null });
  for (const token of tokens) {
    const id = tokenCreatureId(token);
    if (token.actor && !everyone.has(id)) everyone.set(id, { actor: token.actor, token });
  }
  for (const combatant of startedCombat()?.turns ?? []) {
    const id = combatantCreature(combatant);
    if (id && combatant.actor && !everyone.has(id)) everyone.set(id, { actor: combatant.actor, token: combatant.token });
  }
  for (const actor of game.actors) if (!everyone.has(actor.id) && ((waitsWithoutMap(actor) && !actor.statuses.has('dead')) || leftWithoutMap(actor))) everyone.set(actor.id, { actor, token: null });
  const readable = [...everyone].flatMap(([id, { actor, token }]) => {
    try {
      return [creature(id, actor, token)];
    } catch {
      return [];
    }
  });
  const creatures = readable.slice(0, LIMITS.creatures);
  const map = scene && (mapFileSchema.safeParse(flagOf(scene, 'map')).data ?? null);
  return {
    scene: scene && { id: scene.id, map: map ?? null, ...(isPicture(scene) && { picture: true as const }), ...(map && { doors: doorPlaces(scene) }), name: named(scene.name), columns: squares(scene).columns, rows: squares(scene).rows, perSquare: scene.grid.distance, units: unitsOf(scene), ...(scene.grid.isHexagonal && { hexes: lie(scene) }), secretDoors: doorsThat(scene, ({ door }) => door === SECRET_DOOR), lockedDoors: doorsThat(scene, ({ door, ds }) => door === DOOR && ds === LOCKED) },
    scenes: [...game.scenes].slice(0, LIMITS.creatures).map(({ id, name }) => ({ id, name: named(name) })),
    creatures,
    leftOut: everyone.size - creatures.length,
    fight: readFight(),
  };
}

export interface Found {
  id: string;
  name: string;
  actor: FoundryActor;
  /** On the scene that is shown, or the one it was named by. */
  token: FoundryToken | null;
  kind: CreatureKind;
}

/** The one a command means. Those who are only stored in the world, and take no part, are left alone. */
export function findCreature(id: string): Found {
  const [first = '', second] = id.split('.');
  let token: FoundryToken | null;
  let actor: FoundryActor | null | undefined;
  if (second !== undefined) {
    token = game.scenes.get(first)?.tokens.get(second) ?? null;
    actor = token?.actor;
  } else {
    actor = game.actors.get(first);
    token = [...(activeScene()?.tokens ?? [])].find((candidate) => candidate.actorLink && candidate.actorId === first) ?? null;
    const takesPart = actor && (token || inParty(actor) || waitsWithoutMap(actor) || leftWithoutMap(actor) || startedCombat()?.turns.some((combatant) => combatantCreature(combatant) === first));
    if (!takesPart) actor = undefined;
  }
  if (!actor) throw new Rejection('There is no creature with that id here');
  return { id, name: named(token?.name ?? actor.name), actor, token, kind: kindOf(actor) };
}

/** What a player may know of a change depends on who it is. */
export const about = ({ name, kind }: Found): Pick<HpChange, 'name' | 'kind'> => ({ name, kind });
