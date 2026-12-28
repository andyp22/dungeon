import {
  ABILITIES, CHARACTER_LIMITS, COINS, type Character, type CommandArgs, type CommandData, type HpChange, SKILLS, characterSchema, clip,
} from '@dungeon/shared';
import { type Found, about, flagOf, inParty } from './creatures';
import { Rejection } from './rejection';

const L = CHARACTER_LIMITS;
const named = (name: unknown) => clip(typeof name === 'string' ? name : '', L.name);

const isPlayerCharacter = (actor: FoundryActor) => actor.type === 'character' && actor.hasPlayerOwner;

/** The only actors a player can be asked to roll for. */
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
  // A companion can be one of the rulebook's own people, with a shorter sheet.
  const levelled = actor.type === 'character';
  const each = <Key extends string, Value>(keys: readonly Key[], value: (key: Key) => Value) =>
    Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<Key, Value>;
  return {
    id: actor.id,
    name: named(actor.name),
    companion: flagOf(actor, 'companion') === true,
    players: users.filter((user) => !user.isGM && actor.testUserPermission(user, 'OWNER')).slice(0, L.characters).map(({ name }) => named(name)),
    race: race ? named(typeof race === 'string' ? race : race.name) : null,
    classes: items
      .filter(({ type }) => type === 'class')
      .slice(0, L.classes)
      .map(({ name, system }) => {
        const subclass = subclasses.find((item) => item.system.classIdentifier === system.identifier);
        return { name: named(name), subclass: subclass ? named(subclass.name) : null, level: system.levels ?? 0 };
      }),
    level: details.level ?? 0,
    // For a monster it is what beating it is worth.
    xp: levelled ? (details.xp?.value ?? null) : null,
    hp: { value: attributes.hp.value, max: attributes.hp.effectiveMax, temp: attributes.hp.temp ?? 0 },
    ac: attributes.ac.value ?? null,
    abilities: each(ABILITIES, (key) => {
      const ability = abilities[key];
      return { score: ability?.value ?? 10, modifier: ability?.mod ?? 0, save: ability?.save.value ?? 0 };
    }),
    skills: each(SKILLS, (key) => skills[key]?.total ?? 0),
    passivePerception: skills.prc?.passive ?? 10,
    inspiration: attributes.inspiration ?? false,
    conditions: [...actor.statuses].slice(0, L.conditions).map(named),
    exhaustion: attributes.exhaustion ?? 0,
    deathSaves: { success: attributes.death.success, failure: attributes.death.failure },
    spellSlots: Object.entries(spells ?? {})
      .filter(([, { max }]) => max > 0)
      .slice(0, L.slots)
      .map(([key, { level, value, max }]) => ({ level, left: value, max, pact: key === 'pact' })),
    spells: known.slice(0, L.spells).map(({ name }) => named(name)),
    items: things.slice(0, L.items).map(({ name, type, system }) => ({
      name: named(name), type: named(type), quantity: system.quantity ?? 1, equipped: system.equipped ?? false, attuned: system.attuned ?? false,
    })),
    leftOut: Math.max(0, things.length - L.items) + Math.max(0, known.length - L.spells),
    currency: each(COINS, (key) => currency?.[key] ?? 0),
  };
}

export function readCharacters(actors: Iterable<FoundryActor>, users: Iterable<FoundryUser>): CommandData<'read_characters'> {
  const all = [...actors].filter(inParty);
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

async function changeHitPoints(found: Found, parts: DamagePart[], critical = false): Promise<HpChange> {
  const { actor, kind } = found;
  const before = hitPoints(actor);
  const { amount, temp } = actor.calculateDamage(parts) || { amount: 0, temp: 0 };
  // One update of the actor, so it happens whole or not at all.
  await actor.applyDamage(parts);
  const after = hitPoints(actor);
  // A monster dies at 0; the party makes death saving throws.
  if (kind === 'other' && (after.value === 0) !== actor.statuses.has('dead')) await actor.toggleStatusEffect('dead', { active: after.value === 0, overlay: true });
  let failures: number | undefined;
  if (kind !== 'other' && before.value === 0 && amount > 0) {
    failures = Math.min(3, actor.system.attributes.death.failure + (critical ? 2 : 1));
    await actor.update({ 'system.attributes.death.failure': failures });
  }
  return {
    ...(failures !== undefined && { failures }),
    ...(amount > 0 && actor.statuses.has('concentrating') && { concentrating: true as const }),
    ...about(found), amount: amount - temp, before, after, max: actor.system.attributes.hp.effectiveMax,
  };
}

/** Takes damage as `dnd5e` counts it: resistances, vulnerabilities and temporary hit points. */
export const applyDamage = (found: Found, parts: CommandArgs<'apply_damage'>['parts'], magical: boolean, critical = false) =>
  changeHitPoints(found, parts.map(({ amount, type }) => ({ value: amount, type, properties: new Set(magical ? ['mgc'] : []) })), critical);

export const heal = (found: Found, amount: number, temporary: boolean) =>
  changeHitPoints(found, [{ value: amount, type: temporary ? 'temphp' : 'healing' }]);

export async function setCondition(actor: FoundryActor, condition: string, active: boolean) {
  if (condition === 'concentrating') {
    if (active) throw new Rejection('Concentration starts by casting the spell');
    await actor.endConcentration();
    return { name: named(actor.name), active: actor.statuses.has(condition) };
  }
  if (active && actor.system.traits.ci.value.has(condition)) throw new Rejection(`${named(actor.name)} is immune to being ${condition}`);
  await actor.toggleStatusEffect(condition, { active, ...(condition === 'dead' && { overlay: true }) });
  return { name: named(actor.name), active: actor.statuses.has(condition) };
}

/** A companion has nobody else to press the button on their sheet. Short rests spend hit dice as needed. */
export async function rest({ actor, name, kind }: Found, length: 'short' | 'long'): Promise<CommandData<'rest'>> {
  if (kind !== 'companion') throw new Rejection(kind === 'player' ? `${name} is a player's character, who rests with the button on the sheet` : `${name} is not of the party`);
  const before = actor.system.attributes.hp.value;
  if (length === 'long') await actor.longRest({ dialog: false, chat: false, newDay: true });
  else await actor.shortRest({ dialog: false, chat: false, autoHD: true });
  const { value, effectiveMax } = actor.system.attributes.hp;
  return { name, before, after: value, max: effectiveMax };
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
  if (xp && actor.type !== 'character') throw new Rejection(`${named(actor.name)} has no levels, so experience points mean nothing to them`);
  if (xp && !xpInUse) throw new Rejection('This world does not use experience points');
  const found = [];
  for (const { entry, quantity } of items) found.push(await itemData(entry, quantity));

  const { details, currency: purse } = actor.system;
  const changes: Record<string, number> = {};
  const had = actor.type === 'character' ? (details.xp?.value ?? null) : null;
  const total = xp ? (had ?? 0) + xp : had;
  if (xp && total !== null) changes['system.details.xp.value'] = total;
  for (const coin of COINS) if (currency[coin]) changes[`system.currency.${coin}`] = (purse?.[coin] ?? 0) + currency[coin];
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
