import { z } from 'zod';
import { CHARACTER_LIMITS, characterSchema } from './character';
import { diceFormulaSchema } from './dice';
import { foundryIdSchema, requestIdSchema } from './ids';
import { type CommandEnvelope, type CommandResult, rollSchema } from './messages';
import { describeIssues, shorten } from './issues';
import { LIMITS } from './limits';
import { mapFileSchema, mapSceneSchema, wallPlaceSchema } from './map';
import { abilitySchema, coinsSchema, conditionSchema, damageTypeSchema, skillSchema } from './rules';
import { creatureIdSchema, creatureKindSchema, creatureSchema, dispositionSchema, fightSchema, placeSchema, squareSchema } from './scene';

const check = z.strictObject({ kind: z.literal('check'), ability: abilitySchema });
const save = z.strictObject({ kind: z.literal('save'), ability: abilitySchema });
const skill = z.strictObject({ kind: z.literal('skill'), skill: skillSchema, ability: abilitySchema.optional() });
const death = z.strictObject({ kind: z.literal('death') });

/** What a player can be asked to roll. */
export const rollSpecSchema = z.discriminatedUnion('kind', [
  check,
  save,
  skill,
  /** `tool` is a dnd5e tool id, such as thief. */
  z.strictObject({ kind: z.literal('tool'), tool: z.string().regex(/^[a-z]{1,20}$/i), ability: abilitySchema }),
  death,
  z.strictObject({ kind: z.literal('dice'), formula: diceFormulaSchema }),
]);

/** How `dnd5e` 5.2.5 names the ways to attack with a weapon. */
export const attackModeSchema = z.enum(['oneHanded', 'twoHanded', 'offhand', 'thrown', 'thrown-offhand', 'ranged']);

/** What a roll card can ask for. The last three come from a fight, never from the model's own words. */
const cardRollSchema = z.discriminatedUnion('kind', [
  ...rollSpecSchema.options,
  z.strictObject({ kind: z.literal('initiative') }),
  z.strictObject({ kind: z.literal('attack'), item: foundryIdSchema, activity: foundryIdSchema, mode: attackModeSchema.optional() }),
  z.strictObject({
    kind: z.literal('damage'),
    item: foundryIdSchema,
    activity: foundryIdSchema,
    mode: attackModeSchema.optional(),
    critical: z.boolean(),
    /** Slot levels above the spell's own. */
    scaling: z.int().min(0).max(20).optional(),
  }),
]);
export type RollSpec = z.infer<typeof cardRollSchema>;

/** What the DM's client can roll for a creature with the numbers of its sheet. */
export const creatureRollSchema = z.discriminatedUnion('kind', [check, save, skill, death]);

export const advantageSchema = z.enum(['normal', 'advantage', 'disadvantage']);

/** What a card asks for and a roll on the sheet did not have, or had and should not. */
export const rollLacksSchema = z.enum(['advantage', 'disadvantage', 'bonus', 'critical', 'not-critical', 'ability', 'mode', 'slot']);
export type RollLacks = z.infer<typeof rollLacksSchema>;

const label = z.string().min(1).max(LIMITS.label);
const page = z.int().min(1).max(10_000);
const title = z.string().max(LIMITS.name);

/** How an actor's hit points changed. `amount` is after resistances, and negative for healing. */
const hpChangeSchema = z.strictObject({
  name: title,
  /** What a player may know of its hit points depends on this. */
  kind: creatureKindSchema,
  amount: z.number(),
  before: z.strictObject({ value: z.number(), temp: z.number() }),
  after: z.strictObject({ value: z.number(), temp: z.number() }),
  max: z.number(),
  /** Failed death saving throws there are now, if this damage added any. */
  failures: z.number().optional(),
  /** It holds a spell, and has to make a saving throw to keep it. */
  concentrating: z.literal(true).optional(),
});
export type HpChange = z.infer<typeof hpChangeSchema>;

/** The rules an entry was written for, if that is known. */
const rulesSchema = z.enum(['2014', '2024']).nullable();

const compendiumHitSchema = z.strictObject({
  entry: title, name: title, type: title, compendium: title, rules: rulesSchema,
  /** A monster's challenge rating. */
  cr: z.number().min(0).optional(),
});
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
      roll: cardRollSchema,
      advantage: advantageSchema,
      bonus: diceFormulaSchema.optional(),
      reason: label.optional(),
      to: foundryIdSchema.optional(),
    }),
    data: z.strictObject({ name: title, asked: z.array(foundryIdSchema).min(1).max(LIMITS.whisperTo) }),
  },
  /**
   * Reminds whoever was asked, as openly or privately as the card was. Not posted if they have
   * rolled, if the card is closed or gone, or a second time. `because` says why a roll on the sheet
   * did not count, and is posted once for each roll that did not, numbered by `miss`, even if they were reminded before.
   */
  remind_roll: {
    args: z.strictObject({ requestId: requestIdSchema, because: rollLacksSchema.optional(), miss: z.int().min(1).optional() }),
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
  /**
   * Rolls a table of a compendium, unseen, and gives the one result, with the dice written in it
   * rolled. Nothing is imported or posted.
   */
  roll_table: {
    args: z.strictObject({ entry: z.string().max(LIMITS.name) }),
    data: z.strictObject({ name: title, total: z.number(), text: z.string().max(LIMITS.pageText) }),
  },
  /** The characters that players own, and the companions. */
  read_characters: {
    args: z.strictObject({}),
    data: z.strictObject({ characters: z.array(characterSchema).max(CHARACTER_LIMITS.characters), leftOut: z.number() }),
  },
  /** The next change any creature of the scene, the fight or the party. */
  apply_damage: {
    args: z.strictObject({
      actorId: creatureIdSchema,
      parts: z.array(z.strictObject({ amount: z.int().min(0).max(10_000), type: damageTypeSchema })).min(1).max(10),
      /** Gets past a resistance to nonmagical attacks. */
      magical: z.boolean(),
      /** Fails two death saving throws of one who is down already, not one. */
      critical: z.boolean().optional(),
    }),
    data: hpChangeSchema,
  },
  heal: {
    args: z.strictObject({ actorId: creatureIdSchema, amount: z.int().min(1).max(10_000), temporary: z.boolean() }),
    data: hpChangeSchema,
  },
  /** `active` in the answer is how it stands: another effect can keep a condition up. */
  set_condition: {
    args: z.strictObject({ actorId: creatureIdSchema, condition: conditionSchema, active: z.boolean() }),
    data: z.strictObject({ name: title, active: z.boolean() }),
  },
  set_exhaustion: {
    args: z.strictObject({ actorId: creatureIdSchema, level: z.int().min(0).max(6) }),
    data: z.strictObject({ name: title, level: z.number() }),
  },
  /** For a companion, who has nobody to rest them. */
  rest: {
    args: z.strictObject({ actorId: foundryIdSchema, length: z.enum(['short', 'long']) }),
    data: z.strictObject({ name: title, before: z.number(), after: z.number(), max: z.number() }),
  },
  /** For a player's character or a companion. */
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
      /** What beating a monster is worth, as `dnd5e` counts it. */
      xp: z.number().min(0).optional(),
      text: z.string().max(LIMITS.pageText),
      page: z.number(),
      pages: z.number(),
      /** What a long entry holds, and the page each part starts on. On the first page only. */
      contents: z.array(z.strictObject({ name: title, page: z.number() })).max(LIMITS.sections).optional(),
    }),
  },
  /** The scene that is shown, everyone who can be named in a command, and the fight. */
  read_scene: {
    args: z.strictObject({}),
    data: z.strictObject({
      scene: z.strictObject({
        id: foundryIdSchema, name: title, columns: z.number(), rows: z.number(),
        /** How far it is across one square or hex, in `units`: ft, or such as miles on a map of a country. */
        perSquare: z.number(), units: title,
        /** Of a hex map: how its hexes lie. */
        hexes: title.optional(),
        /** The words written on the map it was copied from, where, and whether players see them yet. */
        labels: z.array(z.strictObject({ id: foundryIdSchema, text: title, at: placeSchema, shown: z.boolean() })).max(LIMITS.creatures).optional(),
        /** The file of the picture, if the scene was made of a map. */
        map: mapFileSchema.nullable(),
        /** It is only to look at: it has no squares, and nobody stands or fights on it. */
        picture: z.literal(true).optional(),
        /** Those nobody has found, each at a square that touches it. For the DM alone. */
        secretDoors: z.array(z.strictObject({ id: foundryIdSchema, at: placeSchema })).max(LIMITS.creatures),
        /** Those that are locked and not secret. */
        lockedDoors: z.array(z.strictObject({ id: foundryIdSchema, at: placeSchema })).max(LIMITS.creatures),
        /** Where the doors are that everyone sees, on a scene that was made of a map. The service then knows which of its secret doors are found. */
        doors: z.array(wallPlaceSchema).max(LIMITS.doors).optional(),
      }).nullable(),
      /** All scenes of the world. */
      scenes: z.array(z.strictObject({ id: foundryIdSchema, name: title })).max(LIMITS.creatures),
      creatures: z.array(creatureSchema).max(LIMITS.creatures),
      leftOut: z.number(),
      fight: fightSchema.nullable(),
    }),
  },
  /** The sheet of one creature, as text. */
  read_creature: {
    args: z.strictObject({ creatureId: creatureIdSchema, page }),
    data: z.strictObject({ name: title, kind: creatureKindSchema, text: z.string().max(LIMITS.pageText), page: z.number(), pages: z.number() }),
  },
  /**
   * Shows a scene to everyone. One from a compendium is copied first, without what would give it away,
   * and one of a map is made the first time, from a picture that is in Foundry's data already.
   */
  activate_scene: {
    args: z.union([z.strictObject({ sceneId: foundryIdSchema }), z.strictObject({ entry: z.string().max(LIMITS.name) }), z.strictObject({ map: mapSceneSchema })]),
    /** `picture`: it is only to look at. */
    data: z.strictObject({ id: foundryIdSchema, name: title, picture: z.literal(true).optional() }),
  },
  /**
   * Makes a secret door an ordinary one, which players see and can open. One that is ordinary already stays so.
   * Nothing in the walls of a map of a book tells of one, so what makes the way through comes with the command:
   * what is cut out of the walls (`open`), the walls to add, where the door is, and whether it is `locked`. What is
   * done already stays so, also a door that was unlocked since.
   */
  reveal_door: {
    args: z.union([z.strictObject({ sceneId: foundryIdSchema, doorId: foundryIdSchema }), z.strictObject({
      sceneId: foundryIdSchema, open: z.array(wallPlaceSchema).min(1).max(LIMITS.doors), add: z.array(wallPlaceSchema).max(LIMITS.doors), door: wallPlaceSchema, locked: z.literal(true).optional(),
    })]),
    data: z.strictObject({ at: placeSchema, locked: z.boolean() }),
  },
  /** Draws one of the words of the map it was copied from, for everyone. One that is there already stays as it is. */
  reveal_label: {
    args: z.strictObject({ sceneId: foundryIdSchema, labelId: foundryIdSchema }),
    data: z.strictObject({ text: title, at: placeSchema }),
  },
  /** Unlocks a locked door, which stays shut. One that is unlocked already stays so. */
  unlock_door: {
    args: z.strictObject({ sceneId: foundryIdSchema, doorId: foundryIdSchema }),
    data: z.strictObject({ at: placeSchema }),
  },
  /**
   * Puts creatures on the scene that is shown, in the open: every player's client learns of a hidden
   * one too. Without `onMap` they are only made, for a fight without a map.
   */
  spawn: {
    args: z.strictObject({
      entry: z.string().max(LIMITS.name).optional(),
      /** One of the party, or a creature whose kind is here already. */
      creatureId: creatureIdSchema.optional(),
      count: z.int().min(1).max(LIMITS.spawn),
      name: z.string().min(1).max(100).optional(),
      at: squareSchema.optional(),
      disposition: dispositionSchema,
      onMap: z.boolean(),
    }).refine(({ entry, creatureId }) => (entry === undefined) !== (creatureId === undefined), 'needs an entry or a creature, and not both'),
    data: z.strictObject({ creatures: z.array(z.strictObject({ id: creatureIdSchema, name: title, at: placeSchema.nullable() })).min(1).max(LIMITS.spawn) }),
  },
  /** Makes a party member that the DM plays. */
  create_companion: {
    args: z.strictObject({ entry: z.string().max(LIMITS.name), name: z.string().min(1).max(100).optional() }),
    data: z.strictObject({ id: foundryIdSchema, name: title }),
  },
  /** Walks a token along straight lines from square to square. Refused where a wall or someone else is in the way. */
  move_token: {
    args: z.strictObject({ creatureId: creatureIdSchema, path: z.array(squareSchema).min(1).max(LIMITS.path) }),
    data: z.strictObject({ name: title, from: placeSchema, to: placeSchema, distance: z.number(), units: title, speed: z.number().nullable() }),
  },
  /** Starts a fight. Rolls initiative, unseen, for those it is not given for. */
  start_combat: {
    args: z.strictObject({
      fighters: z.array(z.strictObject({ creatureId: creatureIdSchema, initiative: z.number().optional() })).min(1).max(LIMITS.fighters),
      /** Those who cannot act in the first round. */
      surprised: z.array(creatureIdSchema).max(LIMITS.fighters),
    }),
    data: z.strictObject({ fight: fightSchema }),
  },
  /** Ends the turn of this combatant in this round, if it is still under way. `moved` says whether it was. */
  next_turn: {
    args: z.strictObject({ fightId: foundryIdSchema, round: z.int().min(0), combatant: foundryIdSchema }),
    data: z.strictObject({ moved: z.boolean(), fight: fightSchema.nullable() }),
  },
  end_combat: {
    args: z.strictObject({ fightId: foundryIdSchema }),
    data: z.strictObject({ found: z.boolean() }),
  },
  /**
   * Takes the monsters that the DM made and that have fought off the maps and out of the actors,
   * except those to keep, by name or id. Refused while there is a fight.
   */
  remove_monsters: {
    args: z.strictObject({
      keep: z.array(z.string().min(1).max(LIMITS.name)).max(LIMITS.creatures),
      /** Monsters of the DM to take away though they were kept or never fought. */
      remove: z.array(z.string().min(1).max(LIMITS.name)).max(LIMITS.creatures).optional(),
    }),
    data: z.strictObject({ removed: z.array(title).max(LIMITS.creatures), kept: z.array(title).max(LIMITS.creatures) }),
  },
  /**
   * Uses an item or a spell: takes the slot, uses and ammunition, and with `roll` makes its rolls,
   * unseen. Nothing happens to the targets. A target can be given more than once, for several rays.
   */
  use_item: {
    args: z.strictObject({
      creatureId: creatureIdSchema,
      /** The name or id of the item. */
      item: z.string().min(1).max(LIMITS.name),
      /** The name, id or type of one of its activities. */
      activity: z.string().min(1).max(LIMITS.name).optional(),
      targets: z.array(creatureIdSchema).max(LIMITS.targets),
      slotLevel: z.int().min(1).max(9).optional(),
      mode: attackModeSchema.optional(),
      advantage: advantageSchema,
      bonus: diceFormulaSchema.optional(),
      roll: z.boolean(),
    }),
    data: z.strictObject({
      name: title,
      item: z.strictObject({ id: foundryIdSchema, name: title }),
      activity: z.strictObject({ id: foundryIdSchema, name: title, type: title }),
      /** What else the item can do. */
      others: z.array(title).max(20),
      /** Slot levels above the spell's own. */
      scaling: z.number(),
      magical: z.boolean(),
      healing: z.boolean(),
      /** Null if it is no attack. */
      criticalAt: z.number().nullable(),
      save: z.strictObject({ abilities: z.array(abilitySchema).min(1).max(6), dc: z.number(), onSave: z.enum(['half', 'none', 'full']) }).nullable(),
      targets: z.array(z.strictObject({
        id: creatureIdSchema,
        name: title,
        kind: creatureKindSchema,
        ac: z.number().nullable(),
        feet: z.number().nullable(),
        advantage: advantageSchema,
        /** Any hit on it is a critical one. */
        hitIsCritical: z.boolean(),
        /** It fails every Strength and Dexterity saving throw. */
        helpless: z.boolean(),
        /** Of an attack. */
        attack: z.strictObject({ roll: rollSchema, hit: z.boolean(), critical: z.boolean() }).nullable(),
        damage: z.array(rollSchema).max(LIMITS.rolls).nullable(),
      })).max(LIMITS.targets),
      /** For all targets alike, if it is no attack. */
      damage: z.array(rollSchema).max(LIMITS.rolls).nullable(),
      /** Whether it does damage or heals at all. */
      hasDamage: z.boolean(),
    }),
  },
  /** Rolls with the numbers of a creature's sheet, unseen. A death saving throw is marked on the sheet. */
  roll_for: {
    args: z.strictObject({ creatureId: creatureIdSchema, roll: creatureRollSchema, advantage: advantageSchema, bonus: diceFormulaSchema.optional() }),
    data: z.strictObject({ name: title, roll: rollSchema }),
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
