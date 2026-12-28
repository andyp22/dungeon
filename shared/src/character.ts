import { z } from 'zod';
import { foundryIdSchema } from './ids';
import { ABILITIES, COINS, SKILLS } from './rules';

/** The most of each list the DM is shown. The module cuts what is longer. */
export const CHARACTER_LIMITS = { characters: 12, name: 100, conditions: 40, classes: 10, slots: 12, items: 60, spells: 100 } as const;

const L = CHARACTER_LIMITS;
const name = z.string().max(L.name);
const each = <Key extends string, Value extends z.ZodType>(keys: readonly Key[], value: Value) =>
  z.strictObject(Object.fromEntries(keys.map((key) => [key, value])) as Record<Key, Value>);

/** A character of a player or a companion, as `dnd5e` has worked it out. */
export const characterSchema = z.strictObject({
  id: foundryIdSchema,
  name,
  /** A party member that the DM plays. */
  companion: z.boolean(),
  /** The players who own it. */
  players: z.array(name).max(L.characters),
  race: name.nullable(),
  classes: z.array(z.strictObject({ name, subclass: name.nullable(), level: z.number() })).max(L.classes),
  level: z.number(),
  xp: z.number().nullable(),
  hp: z.strictObject({ value: z.number(), max: z.number(), temp: z.number() }),
  ac: z.number().nullable(),
  abilities: each(ABILITIES, z.strictObject({ score: z.number(), modifier: z.number(), save: z.number() })),
  skills: each(SKILLS, z.number()),
  passivePerception: z.number(),
  inspiration: z.boolean(),
  conditions: z.array(name).max(L.conditions),
  exhaustion: z.number(),
  deathSaves: z.strictObject({ success: z.number(), failure: z.number() }),
  /** Only those the character has. */
  spellSlots: z.array(z.strictObject({ level: z.number(), left: z.number(), max: z.number(), pact: z.boolean() })).max(L.slots),
  spells: z.array(name).max(L.spells),
  items: z
    .array(z.strictObject({ name, type: name, quantity: z.number(), equipped: z.boolean(), attuned: z.boolean() }))
    .max(L.items),
  /** How many spells and items the limits left out. */
  leftOut: z.number(),
  currency: each(COINS, z.number()),
});
export type Character = z.infer<typeof characterSchema>;
