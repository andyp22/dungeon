import { createHash, randomUUID } from 'node:crypto';
import type { Creature } from '@dungeon/shared';
import { z } from 'zod';
import { sleep } from '../abort';
import { type DoneAction, type GameStore, type Step, type Turn, storableJson } from '../db/store';
import { MapProblem, type Maps, NO_MAPS } from '../maps/library';
import type { RunCommand } from './foundry';
import { rolledTwice } from './hits';
import type { ToolOutcome } from './providers/types';
import { NOT_COUNTED } from './rolls';
import { TOOLS } from './tools';
import { type Acting, type Look, type Outcome, Refused, type Target, type ToolDefinition, Uncertain, isUse } from './tool';

/** More calls than any honest turn needs. */
export const MAX_CALLS = 100;

type ActTool = Extract<ToolDefinition, { kind: 'act' }>;

export interface Table {
  turn: Pick<Turn, 'id' | 'privateTo' | 'fight'>;
  store: Pick<
    GameStore,
    'runStep' | 'openStep' | 'openSteps' | 'closeStep' | 'dropStep' | 'addRollRequest' | 'rollPosted' | 'rollStatus' | 'spentFor' | 'closeRoll' | 'takeActions' | 'actionsFor' | 'settledInRound' | 'exchanges' | 'plan' | 'places' | 'bookSections' | 'preparedMaps' | 'mapFile' | 'drawnMaps'
  >;
  /** The map library, if there is one. */
  maps?: (Pick<Maps, 'search' | 'has' | 'rooms' | 'about' | 'scene'> & Partial<Pick<Maps, 'known'>>) | undefined;
  command: RunCommand;
  /** Ends a wait for a player. What is unfinished then goes on when the turn is played again. */
  signal: AbortSignal;
  timing: {
    /** How often to look whether a roll has come in. */
    pollMs: number;
    /** How long to wait for a roll. */
    rollMs: number;
    /** How long after the player wrote or did something else instead they are reminded to roll. */
    remindMs: number;
    /** How long to wait at least, so that a roll made while the service was away can come in. */
    resendMs: number;
  };
}

const UNCERTAIN = {
  uncertain: true,
  note: 'Foundry broke off in the middle, so this may or may not have been applied, in whole or in part. Do not do it again. Look at read_scene or read_characters, and tell the players what you find if it matters.',
};

const lookWith = (command: RunCommand): Look => async (name, args) => {
  const answer = await command(`look-${randomUUID()}`, name, args);
  if (answer.ok) return answer.data;
  throw new Refused(answer.message);
};

/** Runs one step until it has come to an end, and gives the result on record. */
async function perform({ turn, store, maps = NO_MAPS, command, signal, timing }: Table, tool: ActTool | undefined, seq: number, input: unknown): Promise<unknown> {
  const id = `turn-${turn.id}-${seq}`;
  const change: Acting['change'] = async (commandId, name, args) => {
    const answer = await command(commandId, name, args);
    if (answer.ok) return answer.data;
    throw answer.code === 'rejected' ? new Refused(answer.message) : new Uncertain(answer.message);
  };

  const mapScene: Acting['mapScene'] = async (map) => {
    try {
      return await maps.scene(map, (hash, kind, ...book) => store.mapFile(hash, kind, ...book));
    } catch (error) {
      throw error instanceof MapProblem ? new Refused(error.message) : error;
    }
  };

  const ask: Acting['ask'] = async (actorId, { reason, ...request }, part = '') => {
    const requestId = `${id}${part}`;
    await store.addRollRequest(turn.id, { requestId, actorId, ...request });
    let shown = true;
    try {
      const { asked } = await change(`${requestId}-card`, 'post_roll_request', {
        requestId, actorId, ...request, ...(reason !== undefined && { reason }), ...(turn.privateTo !== null && { to: turn.privateTo }),
      });
      await store.rollPosted(requestId, asked);
      const since = Date.now();
      let reminded = false;
      let told = 0;
      for (;;) {
        const { result, closed, waitedMs, typedMs, because, misses } = await store.rollStatus(requestId);
        if (result || closed) break;
        const settled = Date.now() - since >= timing.resendMs;
        if (settled && waitedMs > timing.rollMs) break;
        // The player is at the table and has just rolled, so they are told why at once, and each time.
        // Both reminders are asked again after a restart, and posted once. The wait depends on neither.
        if (because && misses > told) {
          told = misses;
          await command(`${requestId}-reminder-${because}-${misses}`, 'remind_roll', { requestId, because, miss: misses });
        } else if (settled && !reminded && !because && typedMs !== null && typedMs > timing.remindMs) {
          reminded = true;
          await command(`${requestId}-reminder`, 'remind_roll', { requestId });
        }
        await sleep(timing.pollMs, signal);
        signal.throwIfAborted();
      }
    } catch (error) {
      if (error instanceof Refused) await store.closeRoll(requestId);
      if (!(error instanceof Uncertain)) throw error;
      shown = false;
    }
    const rolls = await store.closeRoll(requestId);
    const { typedMs, because } = await store.rollStatus(requestId);
    const spent = await store.spentFor(requestId);
    const also = spent.length ? { spent } : {};
    // Only for show: a late click is refused in any case.
    await command(`${requestId}-close`, 'close_roll_request', { requestId, outcome: rolls ? 'rolled' : 'withdrawn' });
    const [roll] = rolls ?? [];
    if (roll) return { rolled: true, roll, rolls: rolls ?? [], ...also };
    if (!shown) return { rolled: false, why: 'the card may not have been shown' };
    if (because) return { rolled: false, why: `the player rolled on the sheet, which did not count: ${NOT_COUNTED[because]}`, ...also };
    return { ...also, rolled: false, why: typedMs === null ? 'nobody rolled' : 'the player wrote or did something else but did not roll' };
  };

  let outcome: Outcome;
  try {
    if (!tool) throw new Uncertain('This cannot be finished any more');
    outcome = await tool.run({ id, privateTo: turn.privateTo, change, ask, mapScene, mapRooms: (map) => maps.rooms(map), mapKnown: async (file) => maps.known?.(file), aboutMap: (map) => maps.about(map), look: lookWith(command), bookSections: () => store.bookSections(), preparedMaps: () => store.preparedMaps() }, input);
  } catch (error) {
    if (error instanceof Refused) await store.dropStep(turn.id, seq);
    if (!(error instanceof Uncertain)) throw error;
    outcome = { value: UNCERTAIN, events: [{ kind: 'uncertain', data: { tool: tool?.name, input }, hidden: true }] };
  }
  return store.closeStep(turn.id, seq, storableJson(outcome.value), outcome.events);
}

const targetSchema = z.object({ id: z.string(), name: z.string(), kind: z.enum(['player', 'companion', 'other']).optional() });

/** The stored input, if the tool can still use it. A newer version of the service may want another. */
function readInput(tool: ActTool, stored: unknown): unknown {
  const input = z.looseObject({ prepared: z.unknown().optional() }).safeParse(stored).data;
  if (!input) return undefined;
  const { prepared, ...rest } = input;
  const found: Record<string, unknown> = {};
  const asked: Record<string, unknown> = { ...rest };
  for (const field of Object.keys(tool.refs)) {
    const value = rest[field];
    if (value === undefined) continue;
    const targets = z.array(targetSchema).safeParse(Array.isArray(value) ? value : [value]).data;
    if (!targets) return undefined;
    // What was stored before creatures had kinds was about characters of players.
    const whole = targets.map((target) => ({ kind: 'player' as const, ...target }));
    found[field] = Array.isArray(value) ? whole : whole[0];
    asked[field] = Array.isArray(value) ? whole.map(({ id }) => id) : whole[0]?.id;
  }
  const parsed = tool.schema.safeParse(asked).data;
  return parsed && { ...parsed, ...found, ...(prepared !== undefined && { prepared }) };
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

const WHO = {
  any: () => true,
  party: ({ kind }: Creature) => kind !== 'other',
  player: ({ kind }: Creature) => kind === 'player',
};
const NOT_THEM = {
  any: '',
  party: 'That can only be done for one of the party.',
  player: 'That is only for the character of a player. You roll for everyone else, with roll_npc and its character.',
};

/** Puts those the model means in the place of their names or ids. */
async function findCreatures(refs: ActTool['refs'], look: Look, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const fields = Object.entries(refs).filter(([field]) => input[field] !== undefined);
  if (!fields.length) return input;
  const { creatures } = await look('read_scene', {});
  const find = (wanted: string, who: keyof typeof WHO): Target => {
    const same = (name: string) => name.trim().toLowerCase() === wanted.trim().toLowerCase();
    const byId = creatures.find(({ id }) => id === wanted);
    const matches = byId ? [byId] : creatures.filter(({ name }) => same(name));
    const [match, another] = matches;
    if (another) throw new Refused(`Several have that name. Use the id: ${matches.map(({ id, name }) => `${id} (${name})`).join(', ')}`);
    if (!match) throw new Refused(`There is nobody called ${wanted} here. There are: ${creatures.map(({ name }) => name).join(', ') || 'none'}`);
    if (!WHO[who](match)) throw new Refused(`${match.name}: ${NOT_THEM[who]}`);
    return { id: match.id, name: match.name, kind: match.kind };
  };
  return { ...input, ...Object.fromEntries(fields.map(([field, who]) => {
    const value = input[field] as string | string[];
    return [field, Array.isArray(value) ? value.map((wanted) => find(wanted, who)) : find(value, who)];
  })) };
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
  const records = () => ({ plan: () => store.plan(), places: (limit: number) => store.places(limit), bookSections: () => store.bookSections(), preparedMaps: () => store.preparedMaps(), maps: table.maps ?? NO_MAPS });
  const look = lookWith(command);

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

  /**
   * The answer to a call that would do again what was done already, or null: by an earlier attempt,
   * by a player in Foundry, or by an earlier turn in the same round of a fight that a player then
   * did once more in the other way. The code cannot tell a second attack from the same one, so the
   * model has to say which it is.
   */
  async function doneBefore(tool: ActTool, input: Record<string, unknown>): Promise<object | null> {
    const repeats = new Set(tool.repeats(input));
    const leavesOne = ({ name, input: stored }: Step, keys: Set<string>) => {
      const done = TOOLS.find((candidate): candidate is ActTool => candidate.kind === 'act' && candidate.name === name);
      return done?.leaves(stored as Record<string, unknown>).some((key) => keys.has(key)) ?? false;
    };
    const before = earlier.filter((step) => leavesOne(step, repeats));

    // They can have come in since the turn began.
    const { own, elsewhere } = await store.actionsFor(turn.id);
    const matches = (action: DoneAction) => tool.sameAction?.(input, action) ?? false;
    const mine = own.filter(matches);
    const open = elsewhere.filter((action) => matches(action) || (tool.settles?.(input, action) ?? false));

    const keys = [turn.fight, ...[...own, ...elsewhere].map(({ fight }) => fight)];
    const settled = await store.settledInRound(turn.id, keys);
    // Done with cards first, and then with the sheet: the actor is one who has just used the sheet.
    const actors = new Set([...own, ...elsewhere].filter(({ action }) => isUse(action)).map(({ creatureId }) => `use:${creatureId}`));
    const byCard = tool.settles ? settled.steps.filter((step) => step.name === 'use_item' && leavesOne(step, actors) && leavesOne(step, repeats)) : [];
    // Done with the sheet first, and then told in words.
    const bySheet = tool.name === 'use_item' ? settled.actions.filter(matches) : [];

    // One hit whose damage was rolled with a card and with the sheet.
    const twice = { steps: [] as Step[], actions: [] as DoneAction[] };
    if (tool.name === 'apply_damage' || tool.name === 'heal') {
      const turns = await store.exchanges(turn.id, keys);
      const now = turns.pop() ?? { actions: [], steps: [] };
      const found = rolledTwice([...turns, { ...now, actions: own }], tool.name, (input.character as Target).id);
      const known = new Set(before.map(({ key }) => key));
      twice.steps = found.steps.filter((step) => !(now.steps.includes(step) && known.has(step.key)));
      if (twice.steps.length) twice.actions = found.actions.filter((action) => !mine.includes(action));
    }

    const steps = [...before, ...byCard, ...twice.steps];
    const theirs = [...mine, ...open, ...bySheet, ...twice.actions];
    const count = steps.length + theirs.length;
    if (!count || input.further_to === count) return null;
    // Only what the model is told of here. The rest waits for the next turn.
    const heard = [...mine, ...twice.actions];
    if (heard.length) await store.takeActions(turn.id, heard.map(({ actionId }) => actionId));
    return {
      alreadyDone: true,
      note: [
        ...(before.length ? ['Earlier attempts at this turn already did this, and it counts. Below is what was asked for then and what came of it: go by that.'] : []),
        ...(byCard.length ? ['You already did this with use_item in an earlier reply in this round, for this actor and this target, and its damage was applied then. What the player rolled on the sheet since is most likely the same attack once more: then do nothing about it.'] : []),
        ...(twice.steps.length ? ['The damage or healing of this hit was rolled twice, with a card you asked for and on the sheet, and it was applied already. Do nothing about the second roll, unless it belongs to another attack that hit and is not settled.'] : []),
        ...(mine.length ? ['The player has done this in Foundry already, and it counts (inFoundry). Go by what they did, and do with your other tools what follows from it, such as the damage of an attack that hits.'] : []),
        ...(open.length ? ['A player did this in Foundry in the open (inFoundry). It is settled in your next public reply. Do nothing about it here, and answer the private note.'] : []),
        ...(bySheet.length ? ['The player did this on the sheet earlier in this round (inFoundry), and you have settled that. Their words are most likely about the same.'] : []),
        `What you asked for now was not applied. Only for a separate one that comes on top of all of it, call again with further_to ${count}.`,
      ].join(' '),
      ...(steps.length && { earlier: steps.map(({ input: call, result }) => ({ call, result })) }),
      ...(theirs.length && { inFoundry: theirs.map(({ creatureName, action }) => ({ who: creatureName, ...action })) }),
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
        const { check } = tool;
        const found = check && (await hold(() => check(look, input)));
        result = await store.runStep(turn.id, { key: count(input), name, input }, (changes) => tool.run(changes, { ...input, ...found }));
      } else if (tool.kind === 'recall') {
        result = await hold(() => tool.run(records(), input));
      } else if (tool.kind === 'look') {
        result = await hold(async () => tool.run(look, await findCreatures(tool.refs, look, input), records()));
      } else {
        result = await hold(async () => {
          const found = await findCreatures(tool.refs, look, input);
          const repeated = tool.adds ? await doneBefore(tool, found) : null;
          if (repeated) return repeated;
          const identity = tool.identity(found);
          // Of what adds up, its place in the whole turn.
          const key = count(identity, tool.adds ? earlier.filter((step) => step.key.startsWith(`${baseOf(name, identity)}#`)).length : 0);
          // What it depends on is settled before it is written down, so that it goes on alike after a crash.
          const known = earlier.some((step) => step.key === key);
          const prepared = known ? undefined : await tool.prepare?.(look, found, turn, records());
          return act(tool, { name, input: { ...found, ...(prepared !== undefined && { prepared }) } }, key);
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
