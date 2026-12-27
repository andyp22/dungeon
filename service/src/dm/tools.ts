import {
  type Character, type CommandArgs, type CommandData, type CommandName, type HpChange, CONDITIONS,
  advantageSchema, coinsSchema, conditionSchema, damageTypeSchema, diceFormulaSchema, diceTerms, rollSpecSchema,
} from '@dungeon/shared';
import { z } from 'zod';
import type { GameChanges, GameEvent } from '../db/store';
import type { DmTool } from './providers/types';
import { type AskedRoll, describeRoll } from './rolls';

/** The model asked for something that cannot be done, and nothing was changed. It is told the message. */
export class Refused extends Error {}
/** Something may or may not have been done. */
export class Uncertain extends Error {}

/** What a step in Foundry gives: the result for the model, and what is to be remembered. */
export interface Outcome {
  value: unknown;
  events: GameEvent[];
}

/** A step that changes something in Foundry. It can be cut off anywhere and run again, so all it does goes by its ids. */
export interface Acting {
  /** The same each time this step runs. */
  id: string;
  /** The user whose private note the turn answers. */
  privateTo: string | null;
  /** Throws `Refused` or `Uncertain` unless it worked. */
  change: <Name extends CommandName>(id: string, name: Name, args: CommandArgs<Name>) => Promise<CommandData<Name>>;
  /** Puts a roll to the owner of a character and waits for it. */
  ask: (actorId: string, request: AskedRoll & { reason?: string | undefined }) => Promise<Asked>;
}

export type Asked =
  | { rolled: true; roll: CommandData<'roll_dice'>['roll'] }
  | { rolled: false; why: 'nobody rolled' | 'the player wrote something but did not roll' | 'the card may not have been shown' };

/** Asks Foundry for something and changes nothing. Throws `Refused` when it cannot be had. */
export type Look = <Name extends CommandName>(name: Name, args: CommandArgs<Name>) => Promise<CommandData<Name>>;

export type ToolDefinition = DmTool &
  (
    | { kind: 'save'; run: (changes: GameChanges, input: unknown) => Promise<unknown> }
    | { kind: 'look'; run: (look: Look, input: unknown) => Promise<unknown> }
    | {
        kind: 'act';
        /**
         * What makes a call of a later attempt the same step, besides its place among those alike.
         * It is in one way of writing it. A repeat may word the rest, and what only qualifies it, in another way.
         */
        identity: (input: Record<string, unknown>) => unknown;
        /**
         * It adds to what is on the sheet, so doing it again in another form is as wrong as doing it
         * again. Once an earlier attempt has done it to a character, it takes `further_to`.
         */
        adds: boolean;
        run: (acting: Acting, input: unknown) => Promise<Outcome>;
      }
  );

type Parts<Schema extends z.ZodObject> = { name: string; description: string; schema: Schema };

/** Changes the records. Runs in one transaction with the record of the call. */
const save = <Schema extends z.ZodObject>(tool: Parts<Schema> & { run: (changes: GameChanges, input: z.infer<Schema>) => Promise<unknown> }): ToolDefinition => ({
  ...tool, kind: 'save', run: (changes, input) => tool.run(changes, input as z.infer<Schema>),
});
/** Reads from Foundry, afresh each time. */
const look = <Schema extends z.ZodObject>(tool: Parts<Schema> & { run: (ask: Look, input: z.infer<Schema>) => Promise<unknown> }): ToolDefinition => ({
  ...tool, kind: 'look', run: (ask, input) => tool.run(ask, input as z.infer<Schema>),
});
/** Whom the model meant, as found before the step was written down. */
type Target = Pick<Character, 'id' | 'name'>;
type Found<Input> = Omit<Input, 'character'> & (Input extends { character: string } ? { character: Target } : unknown);
/** A formula in one way of writing it: `d20+3` and `3 + 1d20` are the same dice. */
const sameDice = (formula: string) =>
  (diceTerms(formula) ?? []).map((term) => JSON.stringify('keep' in term ? { ...term, keep: term.keep?.replace(/^\D+$/, '$&1') } : term)).sort();
/**
 * A number and not a yes or no: when yet another attempt repeats a further change, whole or in
 * parts, the number is out of date, and nothing is done twice.
 */
const further_to = z.int().min(1).max(100).optional().describe(
  'Leave it out, unless this turn was interrupted and this comes on top of everything you had done to this character with this tool before. Then give how many such calls are already done',
);

/** Changes Foundry. */
const act = <Schema extends z.ZodObject>(
  tool: Parts<Schema> & { same: 'any' | ((input: Found<z.infer<Schema>>) => object); run: (acting: Acting, input: Found<z.infer<Schema>>) => Promise<Outcome> },
): ToolDefinition => ({
  ...tool,
  kind: 'act',
  adds: tool.same === 'any',
  identity: (input) => ({ ...(tool.same !== 'any' && tool.same(input as Found<z.infer<Schema>>)), character: (input.character as Target | undefined)?.id }),
  run: (acting, input) => tool.run(acting, input as Found<z.infer<Schema>>),
});

const character = z.string().min(1).max(100).describe('The name or id of a player character, as read_characters gives it');
const reason = z.string().min(1).max(300);
const why = reason.optional().describe('Why, in a few words, for you alone');
const dc = z.int().min(1).max(40);
const page = z.int().min(1).max(10_000).default(1);

/** Something the players may know of, told again in recaps. The DM's reason for it can give a secret away. */
const shared = (kind: string, data: Record<string, unknown>, because?: string): GameEvent => ({
  kind,
  data: Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)),
  ...(because !== undefined && { secret: { reason: because } }),
  hidden: false,
});
const hitPoints = (kind: 'damage' | 'healing', { name, amount, after, max }: HpChange, because: string | undefined) =>
  shared(kind, {
    who: name,
    amount: Math.abs(amount),
    hp: after.value,
    ...(after.temp > 0 && { temporary: after.temp }),
    max,
  }, because);

export const TOOLS: readonly ToolDefinition[] = [
  save({
    name: 'add_gm_note',
    description:
      'Saves a note to yourself, which you are given back in every later turn. Players never see it. Use it for what you must stay consistent with and cannot tell the players: a secret, a plan, a promise you made. One fact per note.',
    schema: z.strictObject({ text: z.string().min(1).max(2_000) }),
    run: async ({ addNote }, { text }) => {
      await addNote(text);
      return 'saved; now write your reply in full';
    },
  }),
  save({
    name: 'update_npc',
    description:
      'Keeps what you know of one person you run: notes (who they are, how they speak, what they know) and agenda (what they want and plan). You are given it back in later turns. Players never see it. What you give replaces what was there; what you leave out stays.',
    schema: z
      .strictObject({ name: z.string().trim().min(1).max(100), notes: z.string().min(1).max(4_000).optional(), agenda: z.string().min(1).max(2_000).optional() })
      .refine(({ notes, agenda }) => notes ?? agenda, 'give notes or agenda'),
    run: async ({ saveNpc }, npc) => {
      await saveNpc(npc);
      return 'saved';
    },
  }),
  look({
    name: 'read_characters',
    description: "Reads the sheets of the players' characters as they stand now: hit points, armour class, abilities, saves, skills, conditions, spell slots, items, coins and experience.",
    schema: z.strictObject({}),
    run: (ask) => ask('read_characters', {}),
  }),
  look({
    name: 'list_compendiums',
    description: 'Lists the compendiums you may read, with the rules (2014 or 2024) each was written for, if known.',
    schema: z.strictObject({ page }),
    run: (ask, input) => ask('list_compendiums', input),
  }),
  look({
    name: 'search_compendium',
    description: 'Finds compendium entries by words of their name: monsters, spells, items, rules, journals, tables. Entries for the 2014 rules come first; prefer them. An empty query lists everything. Then use read_compendium.',
    schema: z.strictObject({
      query: z.string().max(200),
      type: z.string().min(1).max(64).optional().describe('A document type or a dnd5e type, such as Item, JournalEntry, RollTable, npc, spell or weapon'),
      compendium: z.string().min(1).max(200).optional().describe('The id of one compendium to look in'),
      page,
    }),
    run: (ask, input) => ask('search_compendium', input),
  }),
  look({
    name: 'read_compendium',
    description: 'Reads one compendium entry in full, a page at a time. The text is reference material for you alone: tell the players only what their characters would know, in your own words.',
    schema: z.strictObject({ entry: z.string().min(1).max(200).describe('The entry id that search_compendium gave'), page }),
    run: (ask, input) => ask('read_compendium', input),
  }),
  act({
    name: 'request_roll',
    description:
      "Asks the player of a character to roll, and waits for it: they get a card in the chat with a button, and the character's own bonuses are added. Gives the total and whether it succeeded. Ask for one roll at a time, and only when the outcome matters and is in doubt. The difficulty is never shown to the player.",
    schema: z
      .strictObject({
        character,
        roll: rollSpecSchema.describe('kind check, save, skill, tool, death (a death saving throw) or dice (plain dice, such as 2d6 + 3)'),
        dc: dc.optional().describe('What the total must reach. Needed for a check, save, skill or tool. A death save is always against 10'),
        advantage: advantageSchema.default('normal').describe('From the situation only. What the sheet gives is added by itself'),
        bonus: diceFormulaSchema.optional().describe('Something extra to add, such as 1d4 or -2'),
        reason: reason.optional().describe('What it is for. The player reads this, so it must give nothing away'),
      })
      .refine(({ roll, dc: given }) => given !== undefined || roll.kind === 'death' || roll.kind === 'dice', { path: ['dc'], message: 'give the dc of this roll' }),
    same: ({ roll }) => (roll.kind === 'dice' ? { dice: sameDice(roll.formula) } : roll.kind === 'skill' ? { skill: roll.skill } : roll),
    run: async ({ ask }, { character: { id, name }, dc: given, ...request }) => {
      const target = request.roll.kind === 'death' ? 10 : given;
      const what = { who: name, roll: describeRoll(request.roll) };
      const asked = await ask(id, request);
      if (!asked.rolled) {
        return {
          value: { ...what, rolled: false, why: asked.why, note: 'Do not make up a result. If they wrote something, their message is answered in your next turn.' },
          events: [shared('roll', { ...what, total: null, why: asked.why, reason: request.reason })],
        };
      }
      const { total, formula, dice } = asked.roll;
      const natural = request.roll.kind === 'dice' ? undefined : dice[0]?.results.find(({ active }) => active)?.result;
      const verdict = target === undefined ? {} : { dc: target, success: total >= target };
      return {
        value: {
          ...what, rolled: true, total, natural, formula, ...verdict,
          ...(request.roll.kind === 'death' && { note: 'Foundry has marked it on the sheet.' }),
        },
        events: [{ ...shared('roll', { ...what, total, natural, reason: request.reason }), ...(target !== undefined && { secret: verdict }) }],
      };
    },
  }),
  act({
    name: 'roll_npc',
    description: 'Rolls dice for the world: a monster, a person you run, a random table or chance. The players see nothing of it unless you set show. Never make up a result: roll it.',
    schema: z.strictObject({
      formula: diceFormulaSchema.describe('Dice and whole numbers, such as 1d20 + 4 or 2d20kh + 4'),
      label: reason.describe('What it is for. The players read it if you set show'),
      dc: dc.optional().describe('What the total must reach, if you want that compared. Never shown'),
      show: z.boolean().default(false).describe('Lets those who read your reply see the dice'),
    }),
    same: ({ formula }) => ({ dice: sameDice(formula) }),
    run: async ({ id, privateTo, change }, { formula, label, dc: target, show }) => {
      const { roll } = await change(id, 'roll_dice', { formula, ...(show && { show: { label, ...(privateTo !== null && { to: privateTo }) } }) });
      const verdict = target === undefined ? {} : { dc: target, success: roll.total >= target };
      return {
        value: { label, total: roll.total, dice: roll.dice, ...verdict, shown: show },
        events: [{ ...shared('npc_roll', { label, formula, total: roll.total }), ...(target !== undefined && { secret: verdict }), hidden: !show }],
      };
    },
  }),
  act({
    name: 'apply_damage',
    description:
      "Takes hit points from a player's character on its sheet. Give the damage as rolled: resistances, immunities, vulnerabilities and temporary hit points are taken into account. If a save halves it, halve it first, rounded down.",
    schema: z.strictObject({
      character,
      damage: z.array(z.strictObject({ amount: z.int().min(0).max(10_000), type: damageTypeSchema })).min(1).max(10),
      magical: z.boolean().default(false).describe('A magical attack, which gets past resistance to nonmagical ones'),
      reason: why,
      further_to,
    }),
    same: 'any',
    run: async ({ id, change }, { character: { id: actorId }, damage, magical, reason: because }) => {
      const hit = await change(id, 'apply_damage', { actorId, parts: damage, magical });
      const beyond = hit.amount - hit.before.value - hit.before.temp;
      return {
        value: {
          ...hit,
          ...(hit.after.value === 0 && hit.before.value > 0 && (beyond >= hit.max ? { killedOutright: true } : { note: 'At 0 hit points: unconscious and dying. Set the condition.' })),
        },
        events: [hitPoints('damage', hit, because)],
      };
    },
  }),
  act({
    name: 'heal',
    description: "Gives hit points back to a player's character, up to its maximum, or temporary hit points, which do not add up: the higher number stays.",
    schema: z.strictObject({ character, amount: z.int().min(1).max(10_000), temporary: z.boolean().default(false), reason: why, further_to }),
    same: 'any',
    run: async ({ id, change }, { character: { id: actorId }, amount, temporary, reason: because }) => {
      const healed = await change(id, 'heal', { actorId, amount, temporary });
      return { value: healed, events: [hitPoints('healing', healed, because)] };
    },
  }),
  act({
    name: 'set_condition',
    description: "Puts a condition on a player's character, or takes it off with active false. Exhaustion needs a level from 0 to 6 instead, which is the level it then has.",
    schema: z
      .strictObject({
        character,
        condition: z.enum([...CONDITIONS, 'exhaustion']),
        active: z.boolean().default(true),
        level: z.int().min(0).max(6).optional().describe('For exhaustion only'),
        reason: why,
      })
      .refine(({ condition, level }) => (condition === 'exhaustion') === (level !== undefined), { path: ['level'], message: 'give a level for exhaustion, and for nothing else' }),
    same: ({ condition, active, level }) => (level === undefined ? { condition, active } : { condition, level }),
    run: async ({ id, change }, { character: { id: actorId }, condition, active, level, reason: because }) => {
      if (condition === 'exhaustion') {
        const now = await change(id, 'set_exhaustion', { actorId, level: level ?? 0 });
        return { value: now, events: [shared('condition', { who: now.name, condition, level: now.level }, because)] };
      }
      const now = await change(id, 'set_condition', { actorId, condition: conditionSchema.parse(condition), active });
      return { value: { ...now, condition }, events: [shared('condition', { who: now.name, condition, active: now.active }, because)] };
    },
  }),
  act({
    name: 'grant_reward',
    description:
      "Puts experience points, coins or items on a player's character sheet. It only adds. For a group, call it once for each character with their share. An item is given by the entry id that search_compendium gave.",
    schema: z
      .strictObject({
        character,
        xp: z.int().min(1).max(1_000_000).optional(),
        currency: coinsSchema.optional(),
        items: z.array(z.strictObject({ entry: z.string().min(1).max(200), quantity: z.int().min(1).max(1_000).default(1) })).min(1).max(20).optional(),
        reason: why,
        further_to,
      })
      .refine(({ xp, currency, items }) => xp ?? items ?? Object.values(currency ?? {}).some(Boolean), 'gives nothing'),
    same: 'any',
    run: async ({ id, change }, { character: { id: actorId }, reason: because, ...reward }) => {
      const given = await change(id, 'give_reward', { actorId, xp: reward.xp, currency: reward.currency, items: reward.items });
      return {
        value: { ...given, currency: reward.currency },
        events: [
          shared('reward', { who: given.name, xp: reward.xp, currency: reward.currency, items: given.items.length ? given.items : undefined }, because),
        ],
      };
    },
  }),
];
