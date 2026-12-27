import { type Command, type CommandData, type CommandEnvelope, type CommandResult, LIMITS, MODULE_ID, parseCommand } from '@dungeon/shared';
import { clip } from './chat';
import type { Foundry } from './foundry';
import type { Store } from './store';

/** Foundry never answers a request whose connection dropped. */
export const EXECUTE_TIMEOUT_MS = 30_000;

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

const failure = (id: string, code: 'rejected' | 'failed', message: string): CommandResult => ({
  type: 'command-result',
  id,
  ok: false,
  error: { code, message: clip(message, LIMITS.error) },
});

async function execute(foundry: Foundry, command: Command): Promise<CommandData<Command['name']>> {
  switch (command.name) {
    case 'post_chat':
      return { messageId: await foundry.postChat(command.args.text) };
  }
}

async function withTimeout<Result>(work: Promise<Result>): Promise<Result> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Foundry did not answer in time')), EXECUTE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs commands one at a time and each id at most once. The id is recorded before anything
 * changes, so whatever happens after that, a repeat gets an answer and not a second effect.
 */
export function createCommandRunner(foundry: Foundry, store: Store) {
  async function run(envelope: CommandEnvelope): Promise<CommandResult> {
    const { id } = envelope;
    const parsed = parseCommand(envelope);
    if (!parsed.ok) return parsed.result;
    try {
      const earlier = await store.getCommand(id);
      if (earlier?.state === 'done') return earlier.result;
      if (earlier) return failure(id, 'failed', 'The command was interrupted; it may have been applied');
      if (!foundry.connected()) return failure(id, 'rejected', 'The DM is not connected to Foundry');
      await store.putCommand(id, { state: 'started' });
    } catch (error) {
      return failure(id, 'rejected', `The command could not be recorded: ${describe(error)}`);
    }

    let result: CommandResult;
    try {
      result = { type: 'command-result', id, ok: true, data: await withTimeout(execute(foundry, parsed.command)) };
    } catch (error) {
      result = failure(id, 'failed', describe(error));
    }
    try {
      await store.putCommand(id, { state: 'done', result });
    } catch (error) {
      // A repeat will now be told that the command was interrupted.
      console.error(`${MODULE_ID} | could not record the result of ${id}`, error);
    }
    return result;
  }

  let queue: Promise<unknown> = Promise.resolve();
  return (envelope: CommandEnvelope): Promise<CommandResult> => {
    const result = queue.then(() => run(envelope));
    queue = result;
    return result;
  };
}
