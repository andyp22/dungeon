import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { sleep } from '../abort';
import { type GameStore, type Step, type Turn, storableJson } from '../db/store';
import type { RunCommand } from './foundry';
import type { ToolOutcome } from './providers/types';
import { type Acting, type Look, type Outcome, Refused, TOOLS, type ToolDefinition, Uncertain } from './tools';

/** More calls than any honest turn needs. */
export const MAX_CALLS = 40;

type ActTool = Extract<ToolDefinition, { kind: 'act' }>;

export interface Table {
  turn: Pick<Turn, 'id' | 'privateTo'>;
  store: Pick<
    GameStore,
    'runStep' | 'openStep' | 'openSteps' | 'closeStep' | 'dropStep' | 'addRollRequest' | 'rollPosted' | 'rollStatus' | 'closeRoll'
  >;
  command: RunCommand;
  /** Ends a wait for a player. What is unfinished then goes on when the turn is played again. */
  signal: AbortSignal;
  timing: {
    /** How often to look whether a roll has come in. */
    pollMs: number;
    /** How long to wait for a roll. */
    rollMs: number;
    /** How long after the player wrote something instead they are reminded to roll. */
    remindMs: number;
    /** How long to wait at least, so that a roll made while the service was away can come in. */
    resendMs: number;
  };
}

const UNCERTAIN = {
  uncertain: true,
  note: 'Foundry broke off in the middle, so this may or may not have been applied, in whole or in part. Do not do it again. Look at the character with read_characters, and tell the players what you find if it matters.',
};

/** Runs one step until it has come to an end, and gives the result on record. */
async function perform({ turn, store, command, signal, timing }: Table, tool: ActTool | undefined, seq: number, input: unknown): Promise<unknown> {
  const id = `turn-${turn.id}-${seq}`;
  const change: Acting['change'] = async (commandId, name, args) => {
    const answer = await command(commandId, name, args);
    if (answer.ok) return answer.data;
    throw answer.code === 'rejected' ? new Refused(answer.message) : new Uncertain(answer.message);
  };

  const ask: Acting['ask'] = async (actorId, { reason, ...request }) => {
    await store.addRollRequest(turn.id, { requestId: id, actorId, ...request });
    let shown = true;
    try {
      const { asked } = await change(`${id}-card`, 'post_roll_request', {
        requestId: id, actorId, ...request, ...(reason !== undefined && { reason }), ...(turn.privateTo !== null && { to: turn.privateTo }),
      });
      await store.rollPosted(id, asked);
      const since = Date.now();
      let reminded = false;
      for (;;) {
        const { result, closed, waitedMs, typedMs } = await store.rollStatus(id);
        if (result || closed) break;
        if (Date.now() - since >= timing.resendMs) {
          if (waitedMs > timing.rollMs) break;
          if (!reminded && typedMs !== null && typedMs > timing.remindMs) {
            reminded = true;
            // Asked again after a restart, and posted once. The wait does not depend on it.
            await command(`${id}-reminder`, 'remind_roll', { requestId: id });
          }
        }
        await sleep(timing.pollMs, signal);
        signal.throwIfAborted();
      }
    } catch (error) {
      if (error instanceof Refused) await store.closeRoll(id);
      if (!(error instanceof Uncertain)) throw error;
      shown = false;
    }
    const roll = await store.closeRoll(id);
    const { typedMs } = await store.rollStatus(id);
    // Only for show: a late click is refused in any case.
    await command(`${id}-close`, 'close_roll_request', { requestId: id, outcome: roll ? 'rolled' : 'withdrawn' });
    if (roll) return { rolled: true, roll };
    if (!shown) return { rolled: false, why: 'the card may not have been shown' };
    return { rolled: false, why: typedMs === null ? 'nobody rolled' : 'the player wrote something but did not roll' };
  };

  let outcome: Outcome;
  try {
    if (!tool) throw new Uncertain('This cannot be finished any more');
    outcome = await tool.run({ id, privateTo: turn.privateTo, change, ask }, input);
  } catch (error) {
    if (error instanceof Refused) await store.dropStep(turn.id, seq);
    if (!(error instanceof Uncertain)) throw error;
    outcome = { value: UNCERTAIN, events: [{ kind: 'uncertain', data: { tool: tool?.name, input }, hidden: true }] };
  }
  return store.closeStep(turn.id, seq, storableJson(outcome.value), outcome.events);
}

/** The stored input, if the tool can still use it. A newer version of the service may want another. */
function readInput(tool: ActTool, stored: unknown): unknown {
  const input = z.looseObject({ character: z.strictObject({ id: z.string(), name: z.string() }).optional() }).safeParse(stored).data;
  if (!input) return undefined;
  const { character } = input;
  const parsed = tool.schema.safeParse({ ...input, ...(character && { character: character.id }) }).data;
  return parsed && { ...parsed, ...(character && { character }) };
}

/**
 * Finishes the steps that an interrupted attempt had begun, so that the next one can be told what
 * was done. Safe to repeat.
 */
export async function settleSteps(table: Table): Promise<void> {
  for (const { seq, name, input } of await table.store.openSteps(table.turn.id)) {
    const tool = TOOLS.find((candidate): candidate is ActTool => candidate.kind === 'act' && candidate.name === name);
    const usable = tool && readInput(tool, input);
    if (!usable) await table.store.closeRoll(`turn-${table.turn.id}-${seq}`);
    await perform(table, usable ? tool : undefined, seq, usable ?? input).catch((error: unknown) => {
      if (!(error instanceof Refused)) throw error;
    });
  }
}

const baseOf = (name: string, identity: unknown) => `${name}:${createHash('sha256').update(JSON.stringify(identity)).digest('hex')}`;

/** Finds the character the model means. */
async function findCharacter(look: Look, wanted: string) {
  const { characters } = await look('read_characters', {});
  const same = (name: string) => name.trim().toLowerCase() === wanted.trim().toLowerCase();
  const byId = characters.find(({ id }) => id === wanted);
  const matches = byId ? [byId] : characters.filter(({ name }) => same(name));
  const [match, another] = matches;
  if (another) throw new Refused(`Several characters have that name. Use the id: ${matches.map(({ id, name }) => `${id} (${name})`).join(', ')}`);
  if (!match) throw new Refused(`There is no player character called ${wanted}. There are: ${characters.map(({ name }) => name).join(', ') || 'none'}`);
  return { id: match.id, name: match.name };
}

/**
 * Runs the model's tool calls for one attempt at a turn, one at a time. Each that changes something
 * is a recorded step of the turn, known by what it does and by its place among those alike, so a
 * later attempt gets the earlier result. What adds to a sheet is not done at all by a later attempt,
 * unless the call says that it comes on top. What the model got wrong goes back to it; anything else is fatal
 * to the attempt.
 */
export function createToolExecutor({ onFatal, hold, earlier, ...table }: Table & {
  /** What the attempts before this one did, all of it. */
  earlier: Step[];
  onFatal: (error: unknown) => void;
  /** Runs what is not to count against the model's time. */
  hold: <Result>(work: () => Promise<Result>) => Promise<Result>;
}) {
  const { turn, store, command, signal } = table;
  const seen = new Map<string, number>();
  let calls = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const refuse = (error: string): ToolOutcome => ({ content: JSON.stringify({ error }), isError: true });
  const end = (error: unknown) => {
    onFatal(error);
    return refuse('The turn has ended.');
  };
  const look: Look = async (name, args) => {
    const answer = await command(`look-${randomUUID()}`, name, args);
    if (answer.ok) return answer.data;
    throw new Refused(answer.message);
  };

  async function act(tool: ActTool, step: { name: string; input: Record<string, unknown> }, key: string): Promise<unknown> {
    const { seq, done } = await store.openStep(turn.id, { ...step, key });
    if (!done) return perform(table, tool, seq, step.input);
    return {
      alreadyDone: true,
      note: 'An earlier attempt at this turn did this already, and it counts. What you asked for now was not applied. Below is what was asked for then and what came of it: go by that. Call the tool again only for a separate, further one.',
      call: done.input,
      result: done.value,
    };
  }

  /** The answer to a call that would do again what earlier attempts did to this character, or null. */
  function doneBefore({ name }: ActTool, { character, further_to }: Record<string, unknown>): object | null {
    const idOf = (target: unknown) => (target as { id?: string } | undefined)?.id;
    const before = earlier.filter((step) => step.name === name && idOf((step.input as { character?: unknown }).character) === idOf(character));
    if (!before.length || further_to === before.length) return null;
    return {
      alreadyDone: true,
      note: `Earlier attempts at this turn already did this to this character, and it counts. What you asked for now was not applied. Below is what was asked for then and what came of it: go by that. Only for a separate change that comes on top of all of it, call again with further_to ${before.length}.`,
      earlier: before.map(({ input, result }) => ({ call: input, result })),
    };
  }

  async function run(name: string, raw: unknown): Promise<ToolOutcome> {
    if (signal.aborted) return refuse('The turn has ended.');
    if (++calls > MAX_CALLS) return end(new Error('The model made too many tool calls'));
    const tool = TOOLS.find((candidate) => candidate.name === name);
    if (!tool) return refuse(`There is no tool called ${name}.`);
    /** Counts the same step within this attempt, unless nothing came of it. */
    let base: string | undefined;
    const count = (identity: unknown, before = 0) => {
      base = baseOf(name, identity);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return `${base}#${before + n}`;
    };
    try {
      const parsed = tool.schema.safeParse(storableJson(raw));
      if (!parsed.success) return refuse(z.prettifyError(parsed.error));
      const input: Record<string, unknown> = parsed.data;
      let result: unknown;
      if (tool.kind === 'save') {
        result = await store.runStep(turn.id, { key: count(input), name, input }, (changes) => tool.run(changes, input));
      } else if (tool.kind === 'look') {
        result = await hold(() => tool.run(look, input));
      } else {
        result = await hold(async () => {
          const found = typeof input.character === 'string' ? { ...input, character: await findCharacter(look, input.character) } : input;
          const repeated = tool.adds ? doneBefore(tool, found) : null;
          if (repeated) return repeated;
          const key = tool.identity(found);
          if (!tool.adds) return act(tool, { name, input: found }, count(key));
          // Its place in the whole turn.
          const { length } = earlier.filter((step) => step.key.startsWith(`${baseOf(name, key)}#`));
          return act(tool, { name, input: found }, count(key, length));
        });
      }
      return { content: JSON.stringify(result), isError: false };
    } catch (error) {
      if (!(error instanceof Refused)) return end(error);
      if (base) seen.set(base, (seen.get(base) ?? 1) - 1);
      return refuse(error.message);
    }
  }

  return {
    call: (name: string, input: unknown): Promise<ToolOutcome> => {
      const outcome = queue.then(() => run(name, input));
      queue = outcome;
      return outcome;
    },
    /** Resolves once no call is running. */
    idle: async () => {
      await queue;
    },
  };
}
