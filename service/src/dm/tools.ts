import { createHash } from 'node:crypto';
import { z } from 'zod';
import { type GameChanges, type GameStore, storable } from '../db/store';
import type { DmTool, ToolOutcome } from './providers/types';

/** More calls than any honest turn needs. */
export const MAX_CALLS = 40;

interface ToolDefinition extends DmTool {
  /** Makes the change and gives the result for the model. Runs in one transaction with the record of the call. */
  run: (changes: GameChanges, input: unknown) => Promise<unknown>;
}

const defineTool = <Schema extends z.ZodObject>(tool: {
  name: string;
  description: string;
  schema: Schema;
  run: (changes: GameChanges, input: z.infer<Schema>) => Promise<unknown>;
}): ToolDefinition => ({ ...tool, run: (changes, input) => tool.run(changes, input as z.infer<Schema>) });

export const TOOLS: readonly ToolDefinition[] = [
  defineTool({
    name: 'add_gm_note',
    description:
      'Saves a note to yourself, which you are given back in every later turn. Players never see it. Use it for what you must stay consistent with and cannot tell the players: a secret, a plan, what a character really wants, a promise you made. One fact per note.',
    schema: z.strictObject({ text: z.string().min(1).max(2_000) }),
    run: async ({ addNote }, { text }) => {
      await addNote(text);
      return 'saved; now write your reply in full';
    },
  }),
];

/** JSON without the characters Postgres refuses. */
const storableJson = (value: unknown): unknown =>
  value === undefined
    ? undefined
    : JSON.parse(JSON.stringify(value), (_key, inner: unknown) => (typeof inner === 'string' ? storable(inner) : inner));

/**
 * Runs the model's tool calls for one attempt at a turn, one at a time. Each is a recorded step of
 * the turn, known by its input, so a later attempt that asks for the same thing gets the earlier
 * result. What the model got wrong goes back to it; anything else is fatal to the attempt.
 */
export function createToolExecutor({ turnId, store, signal, onFatal }: {
  turnId: string;
  store: Pick<GameStore, 'runStep'>;
  /** Once it aborts nothing more is applied. */
  signal: AbortSignal;
  onFatal: (error: unknown) => void;
}) {
  const seen = new Map<string, number>();
  let calls = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const refuse = (error: string): ToolOutcome => ({ content: JSON.stringify({ error }), isError: true });
  const end = (error: unknown) => {
    onFatal(error);
    return refuse('The turn has ended.');
  };

  async function run(name: string, raw: unknown): Promise<ToolOutcome> {
    if (signal.aborted) return refuse('The turn has ended.');
    if (++calls > MAX_CALLS) return end(new Error('The model made too many tool calls'));
    const tool = TOOLS.find((candidate) => candidate.name === name);
    if (!tool) return refuse(`There is no tool called ${name}.`);
    try {
      const parsed = tool.schema.safeParse(storableJson(raw));
      if (!parsed.success) return refuse(z.prettifyError(parsed.error));
      const input = parsed.data;
      const base = `${name}:${createHash('sha256').update(JSON.stringify(input)).digest('hex')}`;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      const result = await store.runStep(turnId, { key: `${base}#${count}`, name, input }, (changes) => tool.run(changes, input));
      return { content: JSON.stringify(result), isError: false };
    } catch (error) {
      return end(error);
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
