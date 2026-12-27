import { type CommandArgs, type CommandData, type CommandName, type Command, parseCommandData } from '@dungeon/shared';
import { type Backoff, backoff, untilAborted } from '../abort';
import type { Bridge, ModuleClient } from '../bridge/server';

/** `rejected`: nothing was changed. `failed`: it may or may not have been applied, wholly or in part. */
export type Answer<Name extends CommandName> =
  | { ok: true; data: CommandData<Name> }
  | { ok: false; code: 'rejected' | 'failed'; message: string };

export type RunCommand = <Name extends CommandName>(id: string, name: Name, args: CommandArgs<Name>) => Promise<Answer<Name>>;

/**
 * Has the module of a game run commands. However long Foundry is away, a command is sent again until
 * there is an answer: the module applies an id once and answers a repeat with the first result, so
 * the id must always go with the same arguments. Rejects only when `signal` aborts.
 */
export function createCommander({ execute, game, signal, timing, log }: {
  execute: Bridge['execute'];
  game: ModuleClient;
  signal: AbortSignal;
  timing: Backoff;
  log: (message: string) => void;
}): RunCommand {
  return async (id, name, args) => {
    const pause = backoff(timing, signal);
    for (let tries = 0; ; tries++) {
      let problem: string;
      try {
        const result = await untilAborted(execute({ id, name, args } as Command, game), signal);
        if (result.ok) {
          try {
            return { ok: true, data: parseCommandData(name, result.data) };
          } catch {
            return { ok: false, code: 'failed', message: 'Foundry gave an answer that makes no sense' };
          }
        }
        const { code, message } = result.error;
        if (code !== 'unavailable') return { ok: false, code, message };
        problem = message;
      } catch (error) {
        signal.throwIfAborted();
        problem = error instanceof Error ? error.message : String(error);
      }
      if (tries === 0) log(`Foundry has not answered ${name} yet, and is asked again: ${problem}`);
      await pause();
    }
  };
}
