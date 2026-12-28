import { z } from 'zod';
import { foundryIdSchema } from './ids';
import { LIMITS } from './limits';

/**
 * Whom a command is about: an actor of the world, or `scene.token` for a token that has a copy of
 * its actor of its own, as each of several goblins does.
 */
export const creatureIdSchema = z.string().regex(/^[a-zA-Z0-9]{16}(\.[a-zA-Z0-9]{16})?$/, 'must be the id of a creature');

/** `player`: a character a player plays. `companion`: a party member the DM plays. `other`: everyone else. */
export const creatureKindSchema = z.enum(['player', 'companion', 'other']);
export type CreatureKind = z.infer<typeof creatureKindSchema>;

export const DISPOSITIONS = ['friendly', 'neutral', 'hostile'] as const;
export const dispositionSchema = z.enum(DISPOSITIONS);

/** A square of the scene, counted from its top left corner, which is 0, 0. */
export const squareSchema = z.strictObject({ col: z.int().min(0).max(10_000), row: z.int().min(0).max(10_000) });
export type Square = z.infer<typeof squareSchema>;
/** Where a token is. It may stand outside the map. */
export const placeSchema = z.strictObject({ col: z.int(), row: z.int() });
export type Place = z.infer<typeof placeSchema>;

const title = z.string().max(LIMITS.name);
export const hpSchema = z.strictObject({ value: z.number(), temp: z.number() });

export const creatureSchema = z.strictObject({
  id: creatureIdSchema,
  name: title,
  kind: creatureKindSchema,
  hp: hpSchema.extend({ max: z.number() }),
  ac: z.number().nullable(),
  /** Walking, in feet. */
  speed: z.number().nullable(),
  conditions: z.array(title).max(40),
  /** Whether it can do anything on its turn. */
  canAct: z.boolean(),
  /** Its top left square on the scene that is shown, or null. */
  at: placeSchema.nullable(),
  /** How many squares wide it is. */
  size: z.number(),
  disposition: z.enum([...DISPOSITIONS, 'secret']),
  hidden: z.boolean(),
});
export type Creature = z.infer<typeof creatureSchema>;

const fighterSchema = z.strictObject({
  combatant: foundryIdSchema,
  creature: creatureIdSchema.nullable(),
  name: title,
  kind: creatureKindSchema,
  initiative: z.number().nullable(),
  canAct: z.boolean(),
  defeated: z.boolean(),
});
/** A fight that is under way, in the order of the turns. */
export const fightSchema = z.strictObject({
  id: foundryIdSchema,
  round: z.int().min(0),
  /** The combatant whose turn it is. */
  turn: foundryIdSchema.nullable(),
  order: z.array(fighterSchema).max(LIMITS.fighters),
});
export type Fight = z.infer<typeof fightSchema>;
export type Fighter = Fight['order'][number];
