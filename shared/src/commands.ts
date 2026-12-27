import { z } from 'zod';
import { CHARACTER_LIMITS, characterSchema } from './character';
import { diceFormulaSchema } from './dice';
import { foundryIdSchema, requestIdSchema } from './ids';
import { type CommandEnvelope, type CommandResult, rollSchema } from './messages';
import { describeIssues, shorten } from './issues';
import { LIMITS } from './limits';
import { abilitySchema, coinsSchema, conditionSchema, damageTypeSchema, skillSchema } from './rules';

/** What a player is asked to roll. */
export const rollSpecSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('check'), ability: abilitySchema }),
  z.strictObject({ kind: z.literal('save'), ability: abilitySchema }),
  z.strictObject({ kind: z.literal('skill'), skill: skillSchema, ability: abilitySchema.optional() }),
  /** `tool` is a dnd5e tool id, such as thief. */
  z.strictObject({ kind: z.literal('tool'), tool: z.string().regex(/^[a-z]{1,20}$/i), ability: abilitySchema }),
  z.strictObject({ kind: z.literal('death') }),
  z.strictObject({ kind: z.literal('dice'), formula: diceFormulaSchema }),
]);
export type RollSpec = z.infer<typeof rollSpecSchema>;

export const advantageSchema = z.enum(['normal', 'advantage', 'disadvantage']);

const label = z.string().min(1).max(LIMITS.label);
const page = z.int().min(1).max(10_000);
const title = z.string().max(LIMITS.name);

/** How an actor's hit points changed. `amount` is after resistances, and negative for healing. */
const hpChangeSchema = z.strictObject({
  name: title,
  amount: z.number(),
  before: z.strictObject({ value: z.number(), temp: z.number() }),
  after: z.strictObject({ value: z.number(), temp: z.number() }),
  max: z.number(),
});
export type HpChange = z.infer<typeof hpChangeSchema>;

/** The rules an entry was written for, if that is known. */
const rulesSchema = z.enum(['2014', '2024']).nullable();

const compendiumHitSchema = z.strictObject({ entry: title, name: title, type: title, compendium: title, rules: rulesSchema });
export type CompendiumHit = z.infer<typeof compendiumHitSchema>;

/**
 * Everything the service may ask the module to do. To add a command, add an entry here; the types
 * and the checks on both sides follow. Arguments are strict, so a misspelt one is refused, not ignored.
 *
 * Whatever a command writes to Foundry can be read by every player, hidden or not
 * (docs/spikes/phase-0.md), so no command may carry unrevealed content.
 */
export const commands = {
  /**
   * Posts a chat message as the DM. `text` is plain text: the module escapes it. `to` makes it a
   * whisper to those user ids. It is left out for a public message and never empty, as Foundry
   * shows a message without recipients to everyone.
   */
  post_chat: {
    args: z.strictObject({
      text: z.string().min(1).max(LIMITS.content),
      to: z.array(foundryIdSchema).min(1).max(LIMITS.whisperTo).optional(),
    }),
    data: z.strictObject({ messageId: foundryIdSchema }),
  },
  /**
   * Shows a card with a button that rolls. `reason` can be read by the players; the difficulty is
   * never sent. With `to` the card is whispered to that user, who must own the actor. Gives the
   * users who may answer.
   */
  post_roll_request: {
    args: z.strictObject({
      requestId: requestIdSchema,
      actorId: foundryIdSchema,
      roll: rollSpecSchema,
      advantage: advantageSchema,
      bonus: diceFormulaSchema.optional(),
      reason: label.optional(),
      to: foundryIdSchema.optional(),
    }),
    data: z.strictObject({ name: title, asked: z.array(foundryIdSchema).min(1).max(LIMITS.whisperTo) }),
  },
  /**
   * Reminds whoever was asked, as openly or privately as the card was. Not posted if they have
   * rolled, if the card is closed or gone, or a second time.
   */
  remind_roll: {
    args: z.strictObject({ requestId: requestIdSchema }),
    data: z.strictObject({ posted: z.boolean() }),
  },
  /** Takes the button off the card, once the roll was made or is no longer waited for. */
  close_roll_request: {
    args: z.strictObject({ requestId: requestIdSchema, outcome: z.enum(['rolled', 'withdrawn']) }),
    data: z.strictObject({ found: z.boolean() }),
  },
  /** Rolls plain dice. Nothing of it reaches a player unless `show` is given; `to` then makes it a whisper. */
  roll_dice: {
    args: z.strictObject({
      formula: diceFormulaSchema,
      show: z.strictObject({ label, to: foundryIdSchema.optional() }).optional(),
    }),
    data: z.strictObject({ roll: rollSchema }),
  },
  /** The characters that players own. */
  read_characters: {
    args: z.strictObject({}),
    data: z.strictObject({ characters: z.array(characterSchema).max(CHARACTER_LIMITS.characters), leftOut: z.number() }),
  },
  /** The rest change a player's character. Anything else is refused. */
  apply_damage: {
    args: z.strictObject({
      actorId: foundryIdSchema,
      parts: z.array(z.strictObject({ amount: z.int().min(0).max(10_000), type: damageTypeSchema })).min(1).max(10),
      /** Gets past a resistance to nonmagical attacks. */
      magical: z.boolean(),
    }),
    data: hpChangeSchema,
  },
  heal: {
    args: z.strictObject({ actorId: foundryIdSchema, amount: z.int().min(1).max(10_000), temporary: z.boolean() }),
    data: hpChangeSchema,
  },
  /** `active` in the answer is how it stands: another effect can keep a condition up. */
  set_condition: {
    args: z.strictObject({ actorId: foundryIdSchema, condition: conditionSchema, active: z.boolean() }),
    data: z.strictObject({ name: title, active: z.boolean() }),
  },
  set_exhaustion: {
    args: z.strictObject({ actorId: foundryIdSchema, level: z.int().min(0).max(6) }),
    data: z.strictObject({ name: title, level: z.number() }),
  },
  give_reward: {
    args: z
      .strictObject({
        actorId: foundryIdSchema,
        xp: z.int().min(1).max(1_000_000).optional(),
        currency: coinsSchema.optional(),
        items: z.array(z.strictObject({ entry: z.string().max(LIMITS.name), quantity: z.int().min(1).max(1_000) })).min(1).max(20).optional(),
      })
      .refine(({ xp, currency, items }) => xp || items || Object.values(currency ?? {}).some(Boolean), 'gives nothing'),
    data: z.strictObject({ name: title, xp: z.number().nullable(), items: z.array(title).max(20) }),
  },
  /**
   * Reading the compendiums the user allows. One that is not allowed is treated as one that does
   * not exist, and nothing read here is shown, imported or logged.
   */
  list_compendiums: {
    args: z.strictObject({ page }),
    data: z.strictObject({
      compendiums: z.array(z.strictObject({ id: title, title, type: title, entries: z.number(), rules: rulesSchema })).max(LIMITS.hits),
      pages: z.number(),
    }),
  },
  search_compendium: {
    args: z.strictObject({
      /** Words of the name. Empty lists everything. */
      query: z.string().max(200),
      /** A document type or a dnd5e type: Item, JournalEntry, npc, spell. */
      type: z.string().max(64).optional(),
      compendium: z.string().max(LIMITS.name).optional(),
      page,
    }),
    data: z.strictObject({ hits: z.array(compendiumHitSchema).max(LIMITS.hits), total: z.number(), pages: z.number() }),
  },
  read_compendium: {
    args: z.strictObject({ entry: z.string().max(LIMITS.name), page }),
    data: compendiumHitSchema.extend({
      text: z.string().max(LIMITS.pageText),
      page: z.number(),
      pages: z.number(),
      /** What a long entry holds, and the page each part starts on. On the first page only. */
      contents: z.array(z.strictObject({ name: title, page: z.number() })).max(LIMITS.sections).optional(),
    }),
  },
} satisfies Record<string, { args: z.ZodType; data: z.ZodType }>;

export type CommandName = keyof typeof commands;
export type CommandArgs<Name extends CommandName> = z.infer<(typeof commands)[Name]['args']>;
export type CommandData<Name extends CommandName> = z.infer<(typeof commands)[Name]['data']>;

/** One command with its own argument type, as a union over all names. */
export type Command = { [Name in CommandName]: { id: string; name: Name; args: CommandArgs<Name> } }[CommandName];

const isCommandName = (name: string): name is CommandName => Object.hasOwn(commands, name);

/**
 * Checks a received command. A bad one gives a result to send back, so that the service gets an
 * answer instead of waiting for a timeout.
 */
export function parseCommand({ id, name, args }: CommandEnvelope):
  | { ok: true; command: Command }
  | { ok: false; result: CommandResult } {
  const reject = (message: string) => ({
    ok: false as const,
    result: { type: 'command-result' as const, id, ok: false as const, error: { code: 'rejected' as const, message } },
  });
  if (!isCommandName(name)) return reject(`Unknown command ${shorten(name, 64)}`);
  const parsed = commands[name].args.safeParse(args);
  if (!parsed.success) return reject(`Bad arguments for ${name}: ${describeIssues(parsed.error)}`);
  return { ok: true, command: { id, name, args: parsed.data } as Command };
}

/** Checks the data of a successful result. Throws if the module broke its promise. */
export function parseCommandData<Name extends CommandName>(name: Name, data: unknown): CommandData<Name> {
  const parsed = commands[name].data.safeParse(data);
  if (!parsed.success) throw new Error(`Bad data from ${name}: ${describeIssues(parsed.error)}`);
  return parsed.data as CommandData<Name>;
}
