import type { CommandArgs, CommandData, CommandName, Creature, MapScene, RollData } from '@dungeon/shared';
import { z } from 'zod';
import type { DoneAction, GameChanges, GameEvent, GameStore, Turn } from '../db/store';
import type { Maps } from '../maps/library';
import type { DmTool } from './providers/types';
import type { AskedRoll } from './rolls';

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
  /** Puts a roll to the owner of a character and waits for it. A step that asks for several gives each a `part`. */
  ask: (actorId: string, request: AskedRoll & { reason?: string | undefined }, part?: string) => Promise<Asked>;
  /** Puts the picture of a map of the library into Foundry and gives what its scene is made of. Throws `Refused` when it cannot. */
  mapScene: (map: string) => Promise<MapScene>;
  /** Where the rooms of a drawn map are. Nothing for other maps. */
  mapRooms: Maps['rooms'];
  /** What only the DM may know of the scene of a map of the book, by its file. */
  mapKnown: Maps['known'];
  /** What the DM has to know of a map to use it. */
  aboutMap: Maps['about'];
  /** Asks Foundry for something and changes nothing. */
  look: Look;
  /** The sections of the imported adventure of this game, as they are now. */
  bookSections: GameStore['bookSections'];
  /** What only the DM may know of the prepared maps of that adventure, as they are now. */
  preparedMaps: GameStore['preparedMaps'];
}

export type Asked = {
  /** What the player used up on the sheet to make the roll there. */
  spent?: { item: string; spellLevel: number | null }[];
} & (
  | { rolled: true; roll: RollData; /** Damage can be several. */ rolls: RollData[] }
  | { rolled: false; why: string }
);

/** Asks Foundry for something and changes nothing. Throws `Refused` when it cannot be had. */
export type Look = <Name extends CommandName>(name: Name, args: CommandArgs<Name>) => Promise<CommandData<Name>>;

/** What a tool may read of the records, all of the same game, and of the map library. */
export type Records = Pick<GameStore, 'plan' | 'places' | 'bookSections'> & Partial<Pick<GameStore, 'preparedMaps'>> & { maps: Pick<Maps, 'search' | 'has' | 'rooms' | 'about'> & Partial<Pick<Maps, 'known'>> };

/** The fields that name creatures, one or a list, and who may be named. They are found before the tool runs. */
type Refs = Record<string, 'any' | 'party' | 'player'>;
type Input = Record<string, unknown>;

export type ToolDefinition = DmTool &
  (
    | {
        kind: 'save';
        /** What has to be so in Foundry before anything is kept, and what to keep with it. Throws `Refused` when it is not. */
        check?: (look: Look, input: unknown) => Promise<object | void>;
        run: (changes: GameChanges, input: unknown) => Promise<unknown>;
      }
    | { kind: 'recall'; run: (records: Records, input: unknown) => Promise<unknown> }
    | { kind: 'look'; refs: Refs; run: (look: Look, input: unknown, records?: Records) => Promise<unknown> }
    | {
        refs: Refs;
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
        /** What a call would do again if an earlier one has left the same, and what it leaves. Only for what adds. */
        repeats: (input: Input) => string[];
        leaves: (input: Input) => string[];
        /** Whether a player did the same in Foundry, on their own. */
        sameAction?: (input: Input, done: DoneAction) => boolean;
        /** Whether this is a way to settle what a player did in Foundry. */
        settles?: (input: Input, done: DoneAction) => boolean;
        /** Finds out what else has to be known. It is stored with the step, as `prepared`. */
        prepare?: (look: Look, input: Input, turn: Pick<Turn, 'fight'>, records: Records) => Promise<unknown>;
        run: (acting: Acting, input: unknown) => Promise<Outcome>;
      }
  );

type Parts<Schema extends z.ZodObject> = { name: string; description: string; schema: Schema };

/** Whom the model meant, as found before the step was written down. */
export type Target = Pick<Creature, 'id' | 'name' | 'kind'>;
/** The input with a target in the place of each name. */
type Found<Value, Fields extends Refs> = {
  [Key in keyof Value]: Key extends keyof Fields ? (NonNullable<Value[Key]> extends unknown[] ? Target[] | Extract<Value[Key], undefined> : Target | Extract<Value[Key], undefined>) : Value[Key];
};

/** Changes the records. Runs in one transaction with the record of the call. */
export const save = <Schema extends z.ZodObject>(
  { check, ...tool }: Parts<Schema> & { check?: (look: Look, input: z.infer<Schema>) => Promise<object | void>; run: (changes: GameChanges, input: z.infer<Schema>) => Promise<unknown> },
): ToolDefinition => ({
  ...tool, kind: 'save', ...(check && { check: (ask: Look, input: unknown) => check(ask, input as z.infer<Schema>) }), run: (changes, input) => tool.run(changes, input as z.infer<Schema>),
});
/** Reads from the records, afresh each time. */
export const recall = <Schema extends z.ZodObject>(tool: Parts<Schema> & { run: (records: Records, input: z.infer<Schema>) => Promise<unknown> }): ToolDefinition => ({
  ...tool, kind: 'recall', run: (records, input) => tool.run(records, input as z.infer<Schema>),
});
/** Reads from Foundry, afresh each time. */
export const look = <Schema extends z.ZodObject, Fields extends Refs = Record<never, never>>(
  tool: Parts<Schema> & { refs?: Fields; run: (ask: Look, input: Found<z.infer<Schema>, Fields>, records?: Records) => Promise<unknown> },
): ToolDefinition => ({
  ...tool, refs: tool.refs ?? {}, kind: 'look', run: (ask, input, records) => tool.run(ask, input as Found<z.infer<Schema>, Fields>, records),
});

/** An item used or an attack, damage or healing rolled, as opposed to a check or a move. */
export const isUse = (action: DoneAction['action']): boolean =>
  action.kind === 'use' || (action.kind === 'roll' && ['attack', 'damage', 'healing'].includes(action.roll));

const idOf = (input: Input) => (input.character as Target | undefined)?.id;

/** Changes Foundry. `same: 'any'` is for what adds up. */
export const act = <Schema extends z.ZodObject, Fields extends Refs = Record<never, never>, Prepared = undefined>(
  tool: Parts<Schema> & {
    refs?: Fields;
    same: 'any' | ((input: Found<z.infer<Schema>, Fields>) => object);
    repeats?: (input: Found<z.infer<Schema>, Fields>) => string[];
    leaves?: (input: Found<z.infer<Schema>, Fields>) => string[];
    sameAction?: (input: Found<z.infer<Schema>, Fields>, done: DoneAction) => boolean;
    settles?: (input: Found<z.infer<Schema>, Fields>, done: DoneAction) => boolean;
    prepare?: (look: Look, input: Found<z.infer<Schema>, Fields>, turn: Pick<Turn, 'fight'>, records: Records) => Promise<Prepared>;
    run: (acting: Acting, input: Found<z.infer<Schema>, Fields> & { prepared: Prepared }) => Promise<Outcome>;
  },
): ToolDefinition => {
  type Whole = Found<z.infer<Schema>, Fields>;
  const { same, repeats, leaves, sameAction, settles, prepare } = tool;
  const own = (input: Input) => [`${tool.name}:${idOf(input)}`];
  return {
    name: tool.name,
    description: tool.description,
    schema: tool.schema,
    refs: tool.refs ?? {},
    kind: 'act',
    adds: same === 'any',
    identity: (input) => ({ ...(same !== 'any' && same(input as Whole)), character: idOf(input) }),
    repeats: repeats ? (input) => repeats(input as Whole) : own,
    leaves: leaves ? (input) => leaves(input as Whole) : own,
    ...(sameAction && { sameAction: (input: Input, done: DoneAction) => sameAction(input as Whole, done) }),
    ...(settles && { settles: (input: Input, done: DoneAction) => settles(input as Whole, done) }),
    ...(prepare && { prepare: (ask: Look, input: Input, turn: Pick<Turn, 'fight'>, records: Records) => prepare(ask, input as Whole, turn, records) }),
    run: (acting, input) => tool.run(acting, input as Whole & { prepared: Prepared }),
  };
};

/**
 * A number and not a yes or no: when yet another attempt repeats a further change, whole or in
 * parts, the number is out of date, and nothing is done twice.
 */
export const further_to = z.int().min(1).max(100).optional().describe(
  'Leave it out, unless a tool has answered alreadyDone and this comes on top of everything that was done before. Then give the number it told you',
);

export const character = z.string().min(1).max(100).describe('The name or id of a character, companion or other creature, as read_scene gives it');
export const reason = z.string().min(1).max(300);
export const why = reason.optional().describe('Why, in a few words, for you alone');

/** Something the players may know of, told again in recaps. What only the DM knows of it is kept apart. */
export const shared = (kind: string, data: Record<string, unknown>, secret: Record<string, unknown> = {}): GameEvent => {
  const given = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
  const known = given(secret);
  return { kind, data: given(data), ...(Object.keys(known).length && { secret: known }), hidden: false };
};
