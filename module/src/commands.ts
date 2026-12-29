import { type Command, type CommandEnvelope, type CommandResult, LIMITS, MODULE_ID, clip, parseCommand } from '@dungeon/shared';
import type { Foundry } from './foundry';
import { Rejection } from './rejection';
import type { Store } from './store';

/** Foundry never answers a request whose connection dropped. */
export const EXECUTE_TIMEOUT_MS = 30_000;

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

const failure = (id: string, code: 'unavailable' | 'rejected' | 'failed', message: string): CommandResult => ({
  type: 'command-result',
  id,
  ok: false,
  error: { code, message: clip(message, LIMITS.error) },
});

async function execute(foundry: Foundry, command: Command): Promise<unknown> {
  switch (command.name) {
    case 'post_chat':
      return { messageId: await foundry.postChat(command.args.text, command.args.to ?? []) };
    case 'post_roll_request':
      return foundry.postRollRequest(command.args);
    case 'remind_roll':
      return foundry.remindRoll(command.args);
    case 'close_roll_request':
      return foundry.closeRollRequest(command.args);
    case 'roll_dice':
      return foundry.rollDice(command.id, command.args);
    case 'apply_damage':
    case 'heal':
    case 'set_condition':
    case 'set_exhaustion':
    case 'rest':
    case 'give_reward':
      return foundry.changeCharacter(command);
    case 'roll_table':
      return foundry.rollTable(command.args);
    case 'read_characters':
      return foundry.readCharacters();
    case 'list_compendiums':
      return foundry.library.list(command.args.page);
    case 'search_compendium':
      return foundry.library.search(command.args);
    case 'read_compendium':
      return foundry.library.read(command.args);
    case 'read_scene':
    case 'read_creature':
      return foundry.table.read(command);
    case 'activate_scene':
    case 'reveal_door':
    case 'unlock_door':
    case 'reveal_label':
    case 'spawn':
    case 'create_companion':
    case 'move_token':
    case 'start_combat':
    case 'next_turn':
    case 'end_combat':
    case 'remove_monsters':
    case 'use_item':
    case 'roll_for':
      return foundry.table.run(command);
  }
}

/** Change nothing, so they are not recorded, and a repeat reads what is there now. */
const READS = new Set<string>(['read_characters', 'list_compendiums', 'search_compendium', 'read_compendium', 'read_scene', 'read_creature']);

/**
 * May be run again when they were interrupted: they find the message they have posted in the chat
 * log and the creatures, scenes and fights they have made in the world, a turn is ended only if it
 * is still under way, a door that was revealed or unlocked stays so, a label that was drawn is known by its id, monsters that were removed are gone, and a hidden roll that was interrupted was seen by nobody.
 */
const RESUMABLE = new Set<string>(['post_roll_request', 'remind_roll', 'close_roll_request', 'roll_dice', 'roll_table', 'activate_scene', 'reveal_door', 'unlock_door', 'reveal_label', 'spawn', 'create_companion', 'start_combat', 'next_turn', 'end_combat', 'remove_monsters']);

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
  async function read(command: Command): Promise<CommandResult> {
    try {
      return { type: 'command-result', id: command.id, ok: true, data: await withTimeout(execute(foundry, command)) };
    } catch (error) {
      if (error instanceof Rejection) return failure(command.id, 'rejected', error.message);
      // Foundry's own errors can quote what they stumbled over, which may be a secret of the story.
      return failure(command.id, 'failed', 'Foundry could not read it');
    }
  }

  async function run(envelope: CommandEnvelope): Promise<CommandResult> {
    const { id } = envelope;
    const parsed = parseCommand(envelope);
    if (!parsed.ok) return parsed.result;
    if (READS.has(parsed.command.name)) {
      return foundry.connected() ? read(parsed.command) : failure(id, 'unavailable', 'The DM is not connected to Foundry');
    }
    try {
      const earlier = await store.getCommand(id);
      if (earlier?.state === 'done') return earlier.result;
      if (earlier && !RESUMABLE.has(parsed.command.name)) return failure(id, 'failed', 'The command was interrupted; it may have been applied');
      if (!foundry.connected()) return failure(id, 'unavailable', 'The DM is not connected to Foundry');
      await store.putCommand(id, { state: 'started' });
    } catch (error) {
      return failure(id, 'unavailable', `The command could not be recorded: ${describe(error)}`);
    }

    let result: CommandResult;
    try {
      result = { type: 'command-result', id, ok: true, data: await withTimeout(execute(foundry, parsed.command)) };
    } catch (error) {
      result = failure(id, error instanceof Rejection ? 'rejected' : 'failed', describe(error));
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
