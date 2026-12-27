import { type ChatEvent, type CommandResult, LIMITS, clip } from '@dungeon/shared';
import { sleep, untilAborted } from '../abort';
import type { Bridge, ModuleClient } from '../bridge/server';
import { describeError } from '../db/errors';
import { type GameStore, type Turn, storable } from '../db/store';
import { HISTORY_TURNS, NOTES, SYSTEM_PROMPT, buildContext } from './prompt';
import type { DmProvider } from './providers/types';
import { htmlToText } from './text';
import { TOOLS, createToolExecutor } from './tools';

/** How often a turn is tried before the players are told that there is no answer. */
const MAX_ATTEMPTS = 3;
export const GAVE_UP = 'The Dungeon Master cannot answer just now. Say something again in a moment to try once more.';
export const LOST = 'My last reply may not have reached you. If you cannot see it, ask me to repeat it.';

const TIMING = {
  /** How long the model may take over one attempt. */
  turnMs: 300_000,
  /** The first wait before something that failed is tried again. It doubles each time. */
  retryMs: 2_000,
  maxRetryMs: 30_000,
  /** How long a model that was called off gets to say what it used. */
  graceMs: 1_000,
};

export interface DungeonMasterOptions {
  storeFor: (game: ModuleClient) => GameStore;
  provider: DmProvider;
  model: string;
  execute: Bridge['execute'];
  /** Gets no chat, notes or narration: the user is a player too. */
  log: (message: string) => void;
  timing?: typeof TIMING;
}

/**
 * Answers chat. Each game has one turn at a time, and everything a turn needs to go on is in the
 * database: the messages before they are confirmed, the reply before it is posted. The id of the
 * command that posts it comes from the turn, so the module can tell a repeat.
 */
export function createDungeonMaster({ storeFor, provider, model, execute, log, timing = TIMING }: DungeonMasterOptions) {
  const stopping = new AbortController();
  const stop = stopping.signal;
  /** The games with a loop under way, and whether there may be more to do than it has seen. */
  const games = new Map<string, { again: boolean; done: Promise<void> }>();
  let receiving: Promise<unknown> = Promise.resolve();

  /** The growing waits between tries. Each call waits once, and rejects when the service stops. */
  function backoff() {
    let wait = timing.retryMs;
    return async () => {
      await sleep(wait, stop);
      stop.throwIfAborted();
      wait = Math.min(wait * 2, timing.maxRetryMs);
    };
  }

  /** Does something in the database, however long that is away. What it must not lose is not lost. */
  async function insist<Result>(work: () => Promise<Result>): Promise<Result> {
    const pause = backoff();
    for (let tries = 0; ; tries++) {
      try {
        return await work();
      } catch (error) {
        if (tries === 0) log(`Cannot reach the records, and keeps trying: ${describeError(error)}`);
        stop.throwIfAborted();
        await pause();
      }
    }
  }

  /** Has the model play the turn once. */
  async function attempt(store: GameStore, turn: Turn): Promise<string> {
    const broken = new AbortController();
    const signal = AbortSignal.any([stop, broken.signal, AbortSignal.timeout(timing.turnMs)]);
    const executor = createToolExecutor({ turnId: turn.id, store, signal, onFatal: (error) => broken.abort(error) });
    const recording: Promise<void>[] = [];
    try {
      const [history, notes, steps] = await Promise.all([store.history(HISTORY_TURNS), store.notes(NOTES), store.steps(turn.id)]);
      signal.throwIfAborted();
      const run = provider.run({
        model,
        system: SYSTEM_PROMPT,
        context: buildContext({ turn, history, notes, steps }),
        tools: TOOLS,
        callTool: executor.call,
        signal,
        recordUsage: (usage) => {
          recording.push(
            store
              .recordUsage(turn.id, provider.name, usage)
              .catch((error: unknown) => log(`Could not record the tokens used: ${describeError(error)}`)),
          );
        },
      });
      try {
        const reply = clip(storable(await untilAborted(run, signal)).trim(), LIMITS.content);
        // The model may have ended without waiting for its last call.
        await executor.idle();
        signal.throwIfAborted();
        if (!reply) throw new Error('the model said nothing');
        return reply;
      } finally {
        const grace = new AbortController();
        await Promise.race([run.catch(() => {}), sleep(timing.graceMs, grace.signal)]);
        grace.abort();
      }
    } catch (error) {
      // What ended the turn matters more than how the provider reacted to it.
      if (!signal.aborted) throw error;
      const reason: unknown = signal.reason;
      const late = reason instanceof DOMException && reason.name === 'TimeoutError';
      throw late ? new Error(`the model took longer than ${timing.turnMs / 1000} s`, { cause: error }) : reason;
    } finally {
      await executor.idle();
      await Promise.all(recording);
    }
  }

  /** The reply to post, stored. */
  async function compose(store: GameStore, turn: Turn): Promise<string> {
    const pause = backoff();
    let { attempts } = turn;
    while (attempts < MAX_ATTEMPTS) {
      attempts = await insist(() => store.startAttempt(turn.id));
      let reply: string;
      try {
        reply = await attempt(store, turn);
      } catch (error) {
        if (stop.aborted) {
          // Best effort: it only counts towards giving up.
          await store.returnAttempt(turn.id).catch(() => {});
          throw error;
        }
        log(`The DM could not answer (attempt ${attempts} of ${MAX_ATTEMPTS}): ${describeError(error)}`);
        if (attempts < MAX_ATTEMPTS) await pause();
        continue;
      }
      return insist(() => store.saveNarration(turn.id, reply));
    }
    return insist(() => store.saveNarration(turn.id, GAVE_UP, { gaveUp: true }));
  }

  /** Has the module post a text, until it says what became of it. The id must always go with the same text. */
  async function post(id: string, text: string, turn: Turn, game: ModuleClient): Promise<CommandResult> {
    const pause = backoff();
    const args = turn.privateTo === null ? { text } : { text, to: [turn.privateTo] };
    for (let tries = 0; ; tries++) {
      let problem: string;
      try {
        const result = await untilAborted(execute({ id, name: 'post_chat', args }, game), stop);
        if (result.ok || result.error.code === 'failed') return result;
        problem = result.error.message;
      } catch (error) {
        stop.throwIfAborted();
        problem = error instanceof Error ? error.message : String(error);
      }
      if (tries === 0) log(`Cannot post the DM's reply yet, and keeps trying: ${problem}`);
      await pause();
    }
  }

  async function play(store: GameStore, turn: Turn, game: ModuleClient) {
    const reply = turn.narration ?? (await compose(store, turn));
    const result = await post(`turn-${turn.id}`, reply, turn, game);
    if (!result.ok) {
      // It may be there or not, and posting it again could show it twice.
      log(`The DM's reply may not have been posted: ${result.error.message}`);
      await post(`turn-${turn.id}-lost`, LOST, turn, game);
    }
    await insist(() => store.finishTurn(turn.id));
  }

  /** Plays turns while there is anything to answer. */
  async function run(key: string, state: { again: boolean }, game: ModuleClient) {
    const store = storeFor(game);
    for (;;) {
      stop.throwIfAborted();
      state.again = false;
      const turn = await insist(store.openTurn);
      if (turn) await play(store, turn, game);
      else if (!state.again) {
        // At once, so that nobody wakes a loop that has ended.
        games.delete(key);
        return;
      }
    }
  }

  /** Answers whatever waits in a game. Call it when the game connects: work may be left from before. */
  function wake(game: ModuleClient) {
    if (stop.aborted) return;
    const key = JSON.stringify([game.worldId, game.userId]);
    const underWay = games.get(key);
    if (underWay) {
      underWay.again = true;
      return;
    }
    const state = { again: false, done: Promise.resolve() };
    games.set(key, state);
    state.done = run(key, state, game).catch((error: unknown) => {
      games.delete(key);
      if (!stop.aborted) log(`The DM stopped answering in world ${game.worldId}: ${describeError(error)}`);
    });
  }

  async function store(event: ChatEvent, game: ModuleClient) {
    const text = storable(htmlToText(event.content));
    // A picture, say. There is nothing to answer.
    if (!text) return;
    const { author, speaker } = event;
    try {
      await storeFor(game).addMessage({
        messageId: event.messageId,
        authorId: author.userId,
        authorName: storable(author.name),
        character: speaker.actor?.ownedByAuthor && speaker.alias ? storable(speaker.alias) : null,
        fromGm: author.isGm,
        private: event.whisperTo.length > 0,
        text,
      });
    } catch (error) {
      // Drizzle's error quotes the message, and this one is logged.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(describeError(error));
    }
    wake(game);
  }

  return {
    /** Takes charge of a chat message: resolves once it is stored. The answer comes later. */
    receive: (event: ChatEvent, game: ModuleClient): Promise<void> => {
      // One after the other, as several at once could be stored in another order.
      const stored = receiving.then(() => store(event, game));
      receiving = stored.catch(() => {});
      return stored;
    },
    wake,
    /** Calls off what is under way. What is unfinished goes on after the next start. */
    async stop(): Promise<void> {
      stopping.abort(new Error('The service is stopping'));
      await Promise.all([receiving, ...[...games.values()].map(({ done }) => done)]);
    },
  };
}
