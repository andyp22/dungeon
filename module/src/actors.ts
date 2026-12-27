import {
  ABILITIES, CHARACTER_LIMITS, COINS, type Character, type CommandArgs, type CommandData, type HpChange, SKILLS, characterSchema, clip,
} from '@dungeon/shared';
import { Rejection } from './rejection';

const L = CHARACTER_LIMITS;
const named = (name: unknown) => clip(typeof name === 'string' ? name : '', L.name);

const isPlayerCharacter = (actor: FoundryActor) => actor.type === 'character' && actor.hasPlayerOwner;

/** The only actors a command may change. */
export function playerCharacter(actors: { get(id: string): FoundryActor | undefined }, id: string): FoundryActor {
  const actor = actors.get(id);
  if (!actor || !isPlayerCharacter(actor)) throw new Rejection("There is no player's character with that id");
  return actor;
}

const isThing = ({ system }: FoundryItem) => 'quantity' in system;

function character(actor: FoundryActor, users: FoundryUser[]): Character {
  const { attributes, details, abilities, skills, spells, currency } = actor.system;
  const items = [...actor.items];
  const things = items.filter(isThing).sort((a, b) => Number(b.system.equipped ?? false) - Number(a.system.equipped ?? false));
  const known = items.filter(({ type }) => type === 'spell');
  const subclasses = items.filter(({ type }) => type === 'subclass');
  const { race } = details;
  const each = <Key extends string, Value>(keys: readonly Key[], value: (key: Key) => Value) =>
    Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<Key, Value>;
  return {
    id: actor.id,
    name: named(actor.name),
    players: users.filter((user) => !user.isGM && actor.testUserPermission(user, 'OWNER')).slice(0, L.characters).map(({ name }) => named(name)),
    race: race ? named(typeof race === 'string' ? race : race.name) : null,
    classes: items
      .filter(({ type }) => type === 'class')
      .slice(0, L.classes)
      .map(({ name, system }) => {
        const subclass = subclasses.find((item) => item.system.classIdentifier === system.identifier);
        return { name: named(name), subclass: subclass ? named(subclass.name) : null, level: system.levels ?? 0 };
      }),
    level: details.level,
    xp: details.xp.value ?? null,
    hp: { value: attributes.hp.value, max: attributes.hp.effectiveMax, temp: attributes.hp.temp ?? 0 },
    ac: attributes.ac.value ?? null,
    abilities: each(ABILITIES, (key) => {
      const ability = abilities[key];
      return { score: ability?.value ?? 10, modifier: ability?.mod ?? 0, save: ability?.save.value ?? 0 };
    }),
    skills: each(SKILLS, (key) => skills[key]?.total ?? 0),
    passivePerception: skills.prc?.passive ?? 10,
    inspiration: attributes.inspiration,
    conditions: [...actor.statuses].slice(0, L.conditions).map(named),
    exhaustion: attributes.exhaustion,
    deathSaves: { success: attributes.death.success, failure: attributes.death.failure },
    spellSlots: Object.entries(spells)
      .filter(([, { max }]) => max > 0)
      .slice(0, L.slots)
      .map(([key, { level, value, max }]) => ({ level, left: value, max, pact: key === 'pact' })),
    spells: known.slice(0, L.spells).map(({ name }) => named(name)),
    items: things.slice(0, L.items).map(({ name, type, system }) => ({
      name: named(name), type: named(type), quantity: system.quantity ?? 1, equipped: system.equipped ?? false, attuned: system.attuned ?? false,
    })),
    leftOut: Math.max(0, things.length - L.items) + Math.max(0, known.length - L.spells),
    currency: each(COINS, (key) => currency[key] ?? 0),
  };
}

export function readCharacters(actors: Iterable<FoundryActor>, users: Iterable<FoundryUser>): CommandData<'read_characters'> {
  const all = [...actors].filter(isPlayerCharacter);
  const readable = all.flatMap((actor) => {
    // Its owner can write anything into it. One that is broken must not hide the others.
    try {
      const { success, data } = characterSchema.safeParse(character(actor, [...users]));
      return success ? [data] : [];
    } catch {
      return [];
    }
  });
  const characters = readable.slice(0, L.characters);
  return { characters, leftOut: all.length - characters.length };
}

const hitPoints = ({ system: { attributes: { hp } } }: FoundryActor) => ({ value: hp.value, temp: hp.temp ?? 0 });

async function changeHitPoints(actor: FoundryActor, parts: DamagePart[]): Promise<HpChange> {
  const before = hitPoints(actor);
  const { amount, temp } = actor.calculateDamage(parts) || { amount: 0, temp: 0 };
  // One update of the actor, so it happens whole or not at all.
  await actor.applyDamage(parts);
  return { name: named(actor.name), amount: amount - temp, before, after: hitPoints(actor), max: actor.system.attributes.hp.effectiveMax };
}

/** Takes damage as `dnd5e` counts it: resistances, vulnerabilities and temporary hit points. */
export const applyDamage = (actor: FoundryActor, parts: CommandArgs<'apply_damage'>['parts'], magical: boolean) =>
  changeHitPoints(actor, parts.map(({ amount, type }) => ({ value: amount, type, properties: new Set(magical ? ['mgc'] : []) })));

export const heal = (actor: FoundryActor, amount: number, temporary: boolean) =>
  changeHitPoints(actor, [{ value: amount, type: temporary ? 'temphp' : 'healing' }]);

export async function setCondition(actor: FoundryActor, condition: string, active: boolean) {
  if (active && actor.system.traits.ci.value.has(condition)) throw new Rejection(`${named(actor.name)} is immune to being ${condition}`);
  await actor.toggleStatusEffect(condition, { active });
  return { name: named(actor.name), active: actor.statuses.has(condition) };
}

const EXHAUSTION_MS = 10_000;

/** In 5.2.5 the level that counts is read from an effect, which `dnd5e` changes on its own after the update. */
export async function setExhaustion(actor: FoundryActor, level: number) {
  await actor.update({ 'system.attributes.exhaustion': level });
  const until = Date.now() + EXHAUSTION_MS;
  while (actor.system.attributes.exhaustion !== level) {
    if (Date.now() > until) throw new Error('The level of exhaustion was changed, but does not show on the sheet');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return { name: named(actor.name), level };
}

export async function giveReward(
  actor: FoundryActor,
  { xp, currency = {}, items = [] }: Omit<CommandArgs<'give_reward'>, 'actorId'>,
  { xpInUse, itemData }: {
    /** Whether the world counts experience points. */
    xpInUse: boolean;
    /** The data to make an item from. Rejects if there is no such item. */
    itemData: (entry: string, quantity: number) => Promise<{ name: string; data: object[] }>;
  },
): Promise<CommandData<'give_reward'>> {
  if (xp && !xpInUse) throw new Rejection('This world does not use experience points');
  const found = [];
  for (const { entry, quantity } of items) found.push(await itemData(entry, quantity));

  const { details, currency: purse } = actor.system;
  const changes: Record<string, number> = {};
  const total = xp ? (details.xp.value ?? 0) + xp : (details.xp.value ?? null);
  if (xp && total !== null) changes['system.details.xp.value'] = total;
  for (const coin of COINS) if (currency[coin]) changes[`system.currency.${coin}`] = (purse[coin] ?? 0) + currency[coin];
  if (Object.keys(changes).length) await actor.update(changes);
  if (found.length) {
    try {
      await actor.createEmbeddedDocuments('Item', found.flatMap(({ data }) => data), { keepId: true });
    } catch {
      throw new Error('The experience and coins were given, but the items may be missing');
    }
  }
  return { name: named(actor.name), xp: total, items: found.map(({ name }) => named(name)) };
}
