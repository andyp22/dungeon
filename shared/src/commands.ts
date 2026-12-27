import { z } from 'zod';
import { foundryIdSchema } from './ids';
import type { CommandEnvelope, CommandResult } from './messages';
import { describeIssues, shorten } from './issues';
import { LIMITS } from './limits';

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
  return { ok: true, command: { id, name, args: parsed.data } };
}

/** Checks the data of a successful result. Throws if the module broke its promise. */
export function parseCommandData<Name extends CommandName>(name: Name, data: unknown): CommandData<Name> {
  const parsed = commands[name].data.safeParse(data);
  if (!parsed.success) throw new Error(`Bad data from ${name}: ${describeIssues(parsed.error)}`);
  return parsed.data as CommandData<Name>;
}
