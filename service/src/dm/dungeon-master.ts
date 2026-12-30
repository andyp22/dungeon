import { type ActionEvent, type ChatEvent, type Fight, LIMITS, QUIET_SECONDS, type RollResultEvent, type WorldSettings, clip, htmlToText } from '@dungeon/shared';
import { randomUUID } from 'node:crypto';
import { TimeUp, backoff, createClock, sleep, untilAborted } from '../abort';
import type { Bridge, ModuleClient } from '../bridge/server';
import { describeError } from '../db/errors';
import { type GameStore, type Turn, storable, storableJson } from '../db/store';
import { type Table, createToolExecutor, settleSteps } from './executor';
import { fightKey } from './fight';
import { type RunCommand, createCommander } from './foundry';
import { rolledTwice } from './hits';
import type { MapLibrary, Maps } from '../maps/library';
import { MEMORY, type MemoryLimits, sumUp } from './memory';
import { ENDED_ALREADY, PLAN_PLAY_TOOLS } from './campaign-tools';
import { ADVENTURE_GOAL, ADVENTURE_PLAN, BOOK_PLAN, BOOK_PLAN_TOOLS, NEXT_PLAN_PROMPT, NEXT_PLAN_TOOLS, PLAN_PROMPT, PLAN_TOOLS, buildPlanContext, createPlanExecutor, partyOf } from './planner';
import { CONTEXT_LIMITS, FROM_ADVENTURE, FROM_BOOK, FROM_PLAN, HISTORY_TURNS, NOTES, NPCS, NO_PLAN, PLACES, RECAP_PROMPT, SESSION_ZERO, SYSTEM_PROMPT, buildContext, buildRetelling, playerStory } from './prompt';
import type { DmProvider, DmRequest } from './providers/types';
import { judgeSheetRoll, whyNotAnswer } from './rolls';
import { createTokenLog } from './tokens';
import { TOOLS } from './tools';

/** How often a turn is tried before the players are told that there is no answer. */
const MAX_ATTEMPTS = 3;
export const GAVE_UP = 'The Dungeon Master cannot answer just now. Say something again in a moment to try once more.';
/** In place of `GAVE_UP` when the turn had ended a chapter, which stays ended. */
export const ENDED_UNTOLD = 'That part of our story has come to its end, but I could not tell you how just now. Ask me in a moment.';
export const LOST = 'My last reply may not have reached you. If you cannot see it, ask me to repeat it.';
export const NOTHING_YET = 'There is nothing to recap yet. Our story is still to begin.';
export const PLANNING = 'I need a few minutes to plan our campaign. What you write meanwhile, I will answer afterwards.';
export const PLANNED = 'I have planned our campaign. Let us begin.';
export const PLAN_FAILED = 'I could not plan our campaign. We can play without a plan, or you can ask me to try again.';
export const NEXT_PLANNING = 'I need a few minutes to plan what comes next. What you write meanwhile, I will answer afterwards.';
export const NEXT_PLANNED = 'I am ready for what comes next. Tell me when you want to go on.';
export const NEXT_PLAN_FAILED = 'I could not plan what comes next. We can go on all the same, or you can ask me to try again.';

/** Added to the message that a plan is ready when it wishes for maps. It says nothing of them. */
export const MAPS_WANTED = 'If you like, maps for it can be painted first: run /prepare-session in Claude Code. If you skip it, we play all the same.';

/** What the players are told of a planning turn: of a new campaign, and of one under way. */
const OF_A_NEW_CAMPAIGN = { task: 'the campaign', planning: PLANNING, planned: PLANNED, failed: PLAN_FAILED };
const OF_THE_NEXT_CHAPTER = { task: 'the next chapter', planning: NEXT_PLANNING, planned: NEXT_PLANNED, failed: NEXT_PLAN_FAILED };

/** Only for a campaign that runs an imported adventure. */
const BOOK_TOOLS = [{ name: 'search_adventure' }, { name: 'read_adventure' }];

/** A failure in words of the service's own, which can be logged even where an error may quote a secret. */
class Plain extends Error {}

/** What may be logged of a planning turn that failed: an error of a model or a database can quote what it was given. */
function describePlanFailure(error: unknown): string {
  if (error instanceof Plain) return error.message;
  if (!(error instanceof Error)) return 'something went wrong';
  const status = 'status' in error && typeof error.status === 'number' ? ` with status ${error.status}` : '';
  return `${error.constructor.name}${status}`;
}

/** The model is given text as JSON, and now and then writes its quotation marks as it reads them there. */
const unescapeQuotes = (text: string) => text.replace(/\\+(["'])/g, '$1');

/** A message that asks for a recap and says nothing else. */
const RECAP = /^!?\s*recap\s*[.?!]*$/i;

export const TIMING = {
  /** How long the model may take over one attempt, not counting what it waits for. */
  turnMs: 480_000,
  /** The same for planning a campaign, which is much more work. */
  planMs: 1_800_000,
  /** The first wait before something that failed is tried again. It doubles each time. */
  retryMs: 2_000,
  maxRetryMs: 30_000,
  /** How long a model that was called off gets to say what it used. */
  graceMs: 1_000,
  // See `Table`.
  pollMs: 500,
  rollMs: 600_000,
  remindMs: 60_000,
  resendMs: 15_000,
  /** How long a player must have been quiet before the DM reacts to what they did in Foundry, unless the world has set it. */
  settleMs: QUIET_SECONDS.default * 1000,
};

export interface DungeonMasterOptions {
  storeFor: (game: ModuleClient) => GameStore;
  provider: DmProvider;
  model: string;
  /** The model that plans campaigns. */
  planModel?: string;
  execute: Bridge['execute'];
  /** The map library. Without one there are no maps to show. */
  maps?: (Pick<Maps, 'search' | 'has' | 'rooms' | 'scale' | 'scene'> & Partial<Pick<MapLibrary, 'forGame' | 'known'>>) | undefined;
  /** Gets no chat, notes or narration: the user is a player too. */
  log: (message: string) => void;
  timing?: typeof TIMING;
  memory?: MemoryLimits | undefined;
}

/**
 * Answers chat. Each game has one turn at a time, and everything a turn needs to go on is in the
 * database: the messages before they are confirmed, the reply before it is posted. The id of the
 * command that posts it comes from the turn, so the module can tell a repeat.
 */
export function createDungeonMaster({ storeFor, provider, model, planModel = model, execute, maps, log, timing = TIMING, memory = MEMORY }: DungeonMasterOptions) {
  const tokens = createTokenLog(log);
  const stopping = new AbortController();
  const stop = stopping.signal;
  /** The games with a loop under way, and whether there may be more to do than it has seen. */
  const games = new Map<string, { again: boolean; done: Promise<void> }>();
  /** The fight of each game, as far as its module has said. */
  const fights = new Map<string, Fight | null>();
  /** The quiet time of each game, as far as its module has said. */
  const quiet = new Map<string, number>();
  /** Who the companions of each game are, as far as its module has said. */
  const parties = new Map<string, string[]>();
  const timers = new Map<string, NodeJS.Timeout>();
  let receiving: Promise<unknown> = Promise.resolve();

  /** The library as the game of `store` has it: with the maps painted and drawn for it, and those of its book. */
  const mapsOf = (store: GameStore) => maps?.forGame?.({ painted: () => store.mapWishes(), drawn: () => store.drawnMaps(), book: () => store.bookMaps(), known: (file) => store.mapKnown(file) }) ?? maps;

  /** Does something in the database, however long that is away. What it must not lose is not lost. */
  async function insist<Result>(work: () => Promise<Result>): Promise<Result> {
    const pause = backoff(timing, stop);
    for (let tries = 0; ; tries++) {
      try {
        return await work();
      } catch (error) {
        stop.throwIfAborted();
        if (tries === 0) log(`Cannot reach the records, and keeps trying: ${describeError(error)}`);
        await pause();
      }
    }
  }

  /** Has the model write one text. `use` gives what it needs, and says when its tools are done. */
  async function write(
    store: GameStore,
    turn: Turn,
    purpose: 'play' | 'recap' | 'summary' | 'plan',
    use: (limits: { signal: AbortSignal; hold: ReturnType<typeof createClock>['hold']; fail: (error: unknown) => void }) => Promise<
      Pick<DmRequest, 'system' | 'context'> & Partial<Pick<DmRequest, 'breaks' | 'tools' | 'callTool' | 'planning'>> & { idle?: () => Promise<void> }
    >,
  ): Promise<string> {
    const broken = new AbortController();
    // A plan is saved by its tools, and what the planner says besides is thrown away.
    const planning = purpose === 'plan';
    const limitMs = planning ? timing.planMs : timing.turnMs;
    const clock = createClock(limitMs);
    const signal = AbortSignal.any([stop, broken.signal, clock.signal]);
    const recording: Promise<void>[] = [];
    let idle = () => Promise.resolve();
    const used = tokens.run(purpose);
    try {
      const {
        idle: toolsIdle,
        callTool = () => Promise.resolve({ content: '{"error":"There are no tools."}', isError: true }),
        ...request
      } = await use({ signal, hold: clock.hold, fail: (error) => broken.abort(error) });
      if (toolsIdle) idle = toolsIdle;
      signal.throwIfAborted();
      const run = provider.run({
        tools: [],
        ...request,
        callTool: (name, input) => {
          used.call();
          return callTool(name, input);
        },
        model: planning ? planModel : model,
        signal,
        recordUsage: (usage) => {
          used.add(usage);
          recording.push(
            store
              .recordUsage(turn.id, purpose, provider.name, usage)
              .catch((error: unknown) => log(`Could not record the tokens used: ${describeError(error)}`)),
          );
        },
      });
      try {
        const reply = clip(unescapeQuotes(storable(await untilAborted(run, signal))).trim(), LIMITS.content);
        // The model may have ended without waiting for its last call.
        await idle();
        signal.throwIfAborted();
        if (!reply && !planning) throw new Plain('the model said nothing');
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
      throw reason instanceof TimeUp ? new Plain(`the model took longer than ${limitMs / 1000} s`, { cause: error }) : reason;
    } finally {
      await idle();
      clock.stop();
      await Promise.all(recording);
      used.done();
    }
  }

  /** Has the model play the turn once. */
  const attempt = (store: GameStore, turn: Turn, command: RunCommand, fight: Fight | null, companions: string[] | undefined) =>
    write(store, turn, 'play', async ({ signal, hold, fail }) => {
      const [campaign, saved, history, notes, npcs, places, summaries, steps, { elsewhere }] = await Promise.all([
        store.campaign(), store.plan(), store.history(HISTORY_TURNS), store.notes(NOTES), store.npcs(NPCS), store.places(PLACES), store.summaries(), store.steps(turn.id), store.actionsFor(turn.id),
      ]);
      const keys = [turn.fight, ...[...turn.actions, ...elsewhere].map(({ fight: when }) => when)];
      const [{ steps: settled }, turns] = await Promise.all([store.settledInRound(turn.id, keys), store.exchanges(turn.id, keys)]);
      const twice = (['apply_damage', 'heal'] as const).flatMap((tool) => {
        const found = rolledTwice(turns, tool);
        return found.actions.length ? found.steps : [];
      });
      const executor = createToolExecutor({ turn, store, maps: mapsOf(store), command, signal, timing, earlier: steps, hold, onFatal: fail });
      const built = buildContext({ books: campaign ? undefined : await store.bookNames(), agreement: campaign?.agreement, plan: saved, planning: campaign?.planRequested, turn, fight, companions, elsewhere, settled, twice, history, notes, npcs, places, summaries, steps });
      // A tool is paid for only while it can be used: session zero's, the one that asks again for a plan, those of a plan, and those of an imported adventure.
      const unused = campaign?.book ? [] : BOOK_TOOLS;
      const without = (...left: { name: string }[]) => TOOLS.filter(({ name }) => ![...left, ...unused].some((tool) => tool.name === name));
      const startCampaign = { name: 'start_campaign' };
      const planCampaign = { name: 'plan_campaign' };
      const now = saved?.chapters.find(({ ending }) => ending === null);
      const offered = !campaign
        ? { system: `${SYSTEM_PROMPT}\n\n${SESSION_ZERO}`, tools: without(planCampaign, ...PLAN_PLAY_TOOLS) }
        : saved
          ? { system: `${SYSTEM_PROMPT}\n\n${FROM_PLAN}`, tools: without(startCampaign, ...(now && !now.detail && !campaign.planRequested ? [] : [planCampaign])) }
          : campaign.planRequested
            ? { system: SYSTEM_PROMPT, tools: without(startCampaign, planCampaign, ...PLAN_PLAY_TOOLS) }
            : { system: `${SYSTEM_PROMPT}\n\n${NO_PLAN}`, tools: without(startCampaign, ...PLAN_PLAY_TOOLS) };
      const from = campaign?.book ? FROM_BOOK : campaign?.agreement.adventure ? FROM_ADVENTURE : undefined;
      const system = from ? `${offered.system}\n\n${from}` : offered.system;
      return { ...offered, system, ...built, callTool: executor.call, idle: executor.idle };
    });

  /** Tells what has happened, from nothing but what those who read it have seen. */
  async function recap(store: GameStore, turn: Turn): Promise<string> {
    const audiences = turn.privateTo === null ? [null] : [null, turn.privateTo];
    const [summaries, history] = await Promise.all([store.summaries(), store.history(HISTORY_TURNS)]);
    const before = summaries.filter(({ audience }) => audiences.includes(audience));
    const context = buildRetelling(before, playerStory(history, ...audiences), CONTEXT_LIMITS.history);
    if (!context) return NOTHING_YET;
    return write(store, turn, 'recap', () => Promise.resolve({ system: RECAP_PROMPT, context }));
  }

  /** Has the model work on the plan once. What it saves stays, finished or not. */
  const planOnce = (store: GameStore, turn: Turn, command: RunCommand, companions: string[] | undefined) =>
    write(store, turn, 'plan', async ({ signal, hold, fail }) => {
      const [campaign, saved, history, notes, npcs, places, summaries, draft] = await Promise.all([
        store.campaign(), store.plan(), store.history(HISTORY_TURNS), store.notes(NOTES), store.npcs(NPCS), store.places(PLACES), store.summaries(), store.planDraft(),
      ]);
      // With a plan already, it is the next chapter of it that is wanted.
      const current = saved ?? undefined;
      if (!campaign) throw new Plain('there is no campaign');
      const answer = await hold(() => command(`look-${randomUUID()}`, 'read_characters', {}));
      if (!answer.ok) throw new Plain('the party could not be read in Foundry');
      const { characters } = answer.data;
      const party = partyOf(characters);
      const executor = createPlanExecutor({ turnId: turn.id, store, maps: mapsOf(store), command, party, plan: current, book: campaign.book, signal, hold, onFatal: fail });
      const context = buildPlanContext({ agreement: campaign.agreement, plan: current, characters, party, companions, history, notes, npcs, places, summaries, draft });
      const asked = current ? { system: NEXT_PLAN_PROMPT, tools: NEXT_PLAN_TOOLS } : { system: PLAN_PROMPT, tools: PLAN_TOOLS };
      const from = campaign.book ? BOOK_PLAN : campaign.agreement.adventure ? ADVENTURE_PLAN : undefined;
      const system = from ? `${asked.system}\n\n${from}${current ? '' : `\n${ADVENTURE_GOAL}`}` : asked.system;
      const tools = campaign.book ? [...asked.tools, ...BOOK_PLAN_TOOLS] : asked.tools;
      return { system, tools, context, planning: true, callTool: executor.call, idle: executor.idle };
    });

  /**
   * Plans the campaign or its next chapter, and gives the message that says how that went, stored. Nothing the planner
   * writes is posted or logged: the user is a player too.
   */
  async function plan(store: GameStore, turn: Turn, command: RunCommand, companions: () => string[] | undefined): Promise<string> {
    // A chapter that has ended says that the campaign is under way, also after a restart.
    const underWay = (await insist(() => store.plan()))?.chapters.some(({ ending }) => ending !== null);
    const words = underWay ? OF_THE_NEXT_CHAPTER : OF_A_NEW_CAMPAIGN;
    // The id is the turn's, so a restart does not say it again.
    await command(`turn-${turn.id}-planning`, 'post_chat', { text: words.planning });
    log(`Planning ${words.task} with ${planModel}. This takes a few minutes`);
    const planned = async () => (await insist(() => store.campaign()))?.planRequested === false;
    const pause = backoff(timing, stop);
    let { attempts } = turn;
    // Looked at first each time: the plan may have been saved just before something else failed.
    while (!(await planned())) {
      if (attempts >= MAX_ATTEMPTS) {
        log(`Planning ${words.task} was given up`);
        return insist(() => store.failPlan(turn.id, words.failed));
      }
      attempts = await insist(() => store.startAttempt(turn.id));
      try {
        await planOnce(store, turn, command, companions());
        if (!(await planned())) throw new Plain('it ended without saving the plan');
      } catch (error) {
        if (stop.aborted) {
          await store.returnAttempt(turn.id).catch(() => {});
          throw error;
        }
        log(`Could not plan ${words.task} (attempt ${attempts} of ${MAX_ATTEMPTS}): ${describePlanFailure(error)}`);
        if (attempts < MAX_ATTEMPTS) await pause();
      }
    }
    log(`Planned ${words.task}`);
    const wished = await insist(() => store.wishedMaps());
    return insist(() => store.saveNarration(turn.id, wished ? `${words.planned}\n\n${MAPS_WANTED}` : words.planned));
  }

  /** The reply to post, stored. */
  async function compose(store: GameStore, turn: Turn, command: RunCommand, fightNow: () => Promise<Fight | null>, companions: () => string[] | undefined): Promise<string> {
    const table: Table = { turn, store, maps: mapsOf(store), command, signal: stop, timing };
    /** Finishes what an attempt left in the middle, so that the next one can be told of it. */
    const settle = () => insist(() => settleSteps(table));
    const pause = backoff(timing, stop);
    let { attempts } = turn;
    while (attempts < MAX_ATTEMPTS) {
      await settle();
      attempts = await insist(() => store.startAttempt(turn.id));
      let reply: string;
      try {
        reply = await (turn.kind === 'recap' ? recap(store, turn) : attempt(store, { ...turn, actions: await store.takeActions(turn.id) }, command, await fightNow(), companions()));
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
    await settle();
    const steps = await insist(() => store.steps(turn.id));
    const ended = steps.some(({ name, result }) => name === 'complete_chapter' && result !== ENDED_ALREADY);
    return insist(() => store.saveNarration(turn.id, ended ? ENDED_UNTOLD : GAVE_UP, { gaveUp: true }));
  }

  const keyOf = (game: ModuleClient) => JSON.stringify([game.worldId, game.userId]);
  const commanderOf = (game: ModuleClient) => createCommander({ execute, game, signal: stop, timing, log });

  /** The fight as it stands. What the module last said of it can be behind what the DM has done. */
  async function readFight(game: ModuleClient): Promise<Fight | null> {
    const known = fights.get(keyOf(game)) ?? null;
    if (!known) return null;
    const answer = await commanderOf(game)(`look-${randomUUID()}`, 'read_scene', {});
    return answer.ok ? answer.data.fight : known;
  }

  const settleMsOf = (key: string) => quiet.get(key) ?? timing.settleMs;

  /** Looks again once a player who acts in Foundry has been quiet for long enough. */
  async function comeBack(key: string, store: GameStore, game: ModuleClient) {
    const ms = await insist(() => store.settlesIn(settleMsOf(key)));
    clearTimeout(timers.get(key));
    timers.delete(key);
    if (ms !== null && !stop.aborted) timers.set(key, setTimeout(() => wake(game), ms + 10));
  }

  async function play(store: GameStore, turn: Turn, game: ModuleClient) {
    const command = commanderOf(game);
    /** The id must always go with the same text. */
    const post = (id: string, text: string) => command(id, 'post_chat', turn.privateTo === null ? { text } : { text, to: [turn.privateTo] });
    const companions = () => parties.get(keyOf(game));
    const reply = turn.narration ?? (turn.kind === 'plan' ? await plan(store, turn, command, companions) : await compose(store, turn, command, () => readFight(game), companions));
    const result = await post(`turn-${turn.id}`, reply);
    if (!result.ok && result.code === 'failed') {
      // It may be there or not, and posting it again could show it twice.
      log(`The DM's reply may not have been posted: ${result.message}`);
      await post(`turn-${turn.id}-lost`, LOST);
    } else if (!result.ok) log(`Foundry refused the DM's reply: ${result.message}`);
    await insist(() => store.finishTurn(turn.id));

    // Not needed for the next turn, which is then only given more to read.
    const retell = (request: { system: string; context: string }) => write(store, turn, 'summary', () => Promise.resolve(request));
    await sumUp({ store, retell, limits: memory }).catch((error: unknown) => {
      if (!stop.aborted) log(`Could not sum up the older turns: ${describeError(error)}`);
    });
  }

  /** Plays turns while there is anything to answer. */
  async function run(key: string, state: { again: boolean }, game: ModuleClient) {
    const store = storeFor(game);
    for (;;) {
      stop.throwIfAborted();
      state.again = false;
      const fight = fights.get(key) ? await readFight(game) : null;
      const turn = await insist(() => store.openTurn({ fight, settleMs: settleMsOf(key) }));
      if (turn) {
        await play(store, turn, game);
        continue;
      }
      if (fight) await comeBack(key, store, game);
      if (!state.again) {
        // At once, so that nobody wakes a loop that has ended.
        games.delete(key);
        return;
      }
    }
  }

  /** Answers whatever waits in a game. Call it when the game connects: work may be left from before. */
  function wake(game: ModuleClient) {
    if (stop.aborted) return;
    const key = keyOf(game);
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
        recap: RECAP.test(text.trim()),
        text,
      });
    } catch (error) {
      // Drizzle's error quotes the message, and this one is logged.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(describeError(error));
    }
    wake(game);
  }

  async function storeAction(event: ActionEvent, game: ModuleClient) {
    const { messageId, author, creature, private: isPrivate } = event;
    try {
      const store = storeFor(game);
      const action = storableJson(event.action) as ActionEvent['action'];
      const done = {
        actionId: messageId,
        authorId: author.userId,
        authorName: storable(author.name),
        fromGm: author.isGm,
        creatureId: creature.id,
        creatureName: storable(creature.name),
        private: isPrivate,
        // The module tells of the fight before it tells of what is done in it.
        fight: fightKey(fights.get(keyOf(game)) ?? null),
      };
      if (action.kind === 'roll') {
        const { cards = [], kind, roll: made, item, rolls, targets } = action;
        // What the sheet was asked for is only needed here.
        const roll = { kind, roll: made, item, rolls, targets, cards };
        // The module tells only of creatures that the author owns.
        const by = { author, actor: { id: creature.id, ownedByAuthor: true } };
        const { answered, held, refusals } = await store.answerFromSheet({ ...done, action: roll }, cards, (open) => judgeSheetRoll(open, by, action));
        for (const why of refusals) log(`A roll on the sheet answers no card: ${why}`);
        if (answered || held) return;
        await store.addAction({ ...done, action: roll });
      } else await store.addAction({ ...done, action });
    } catch (error) {
      // As above.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(describeError(error));
    }
    wake(game);
  }

  /** One after the other, as several at once could be stored in another order. */
  function inOrder(work: () => Promise<void>): Promise<void> {
    const stored = receiving.then(work);
    receiving = stored.catch(() => {});
    return stored;
  }

  return {
    /** Takes charge of a chat message: resolves once it is stored. The answer comes later. */
    receive: (event: ChatEvent, game: ModuleClient): Promise<void> => inOrder(() => store(event, game)),
    /** Takes charge of what a player did in Foundry: resolves once it is stored. */
    receiveAction: (event: ActionEvent, game: ModuleClient): Promise<void> => inOrder(() => storeAction(event, game)),
    /** Hears how the fight of a game stands, and goes on with it if it is the DM's turn. */
    receiveFight: (fight: Fight | null, game: ModuleClient): void => {
      fights.set(keyOf(game), fight);
      wake(game);
    },
    /** Hears how long to wait for a player, and goes by it at once. */
    receiveSettings: ({ quietSeconds, companions }: WorldSettings, game: ModuleClient): void => {
      quiet.set(keyOf(game), quietSeconds * 1000);
      if (companions) parties.set(keyOf(game), companions);
      wake(game);
    },
    /** Takes charge of a roll: resolves once it is stored as the answer to its request, or ignored for good. */
    receiveRoll: (event: RollResultEvent, game: ModuleClient): Promise<void> => inOrder(async () => {
      let verdict: string;
      try {
        const rolls = storableJson(event.rolls) as RollResultEvent['rolls'];
        verdict = await storeFor(game).answerRoll(event.requestId, rolls, (request) => whyNotAnswer(request, event));
      } catch (error) {
        // eslint-disable-next-line preserve-caught-error
        throw new Error(describeError(error));
      }
      if (verdict !== 'accepted') log(`Ignored a roll: ${verdict}`);
    }),
    wake,
    /** Calls off what is under way. What is unfinished goes on after the next start. */
    async stop(): Promise<void> {
      stopping.abort(new Error('The service is stopping'));
      for (const timer of timers.values()) clearTimeout(timer);
      await Promise.all([receiving, ...[...games.values()].map(({ done }) => done)]);
    },
  };
}
