import type { RollData } from '@dungeon/shared';
import { type SQL, and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { ModuleClient } from '../bridge/server';
import type { TokenCounts } from '../dm/providers/types';
import type { AskedRoll } from '../dm/rolls';
import type { Database } from './client';
import { type TurnKind, events, gmNotes, npcs, playerMessages, rollRequests, summaries, tokenUsage, toolCalls, turns } from './schema';

/** What waits beyond this is left to the next turn. */
export const MESSAGES_PER_TURN = 20;

export interface NewMessage {
  /** Foundry's id of the chat message. */
  messageId: string;
  /** The Foundry user who wrote it. */
  authorId: string;
  authorName: string;
  character: string | null;
  fromGm: boolean;
  /** Whispered to the DM. */
  private: boolean;
  /** Asks for a recap and nothing else. */
  recap: boolean;
  text: string;
}

/** Something that happened by the rules. */
export interface GameEvent {
  kind: string;
  /** What those who saw the turn may know. */
  data: Record<string, unknown>;
  /** What only the DM knows of it. */
  secret?: Record<string, unknown> | null;
  /** Nobody but the DM knows that it happened. */
  hidden: boolean;
}

export interface Turn {
  id: string;
  /** Turns of a game are in this order. */
  seq: number;
  kind: TurnKind;
  /** Whose private note this turn answers, or null when it is public. */
  privateTo: string | null;
  attempts: number;
  narration: string | null;
  gaveUp: boolean;
  messages: NewMessage[];
  events: GameEvent[];
}

export interface Step {
  key: string;
  name: string;
  input: unknown;
  result: unknown;
}

/** A step that was started and has no result yet. */
export type OpenStep = Omit<Step, 'result'> & { seq: number };

export interface Npc {
  name: string;
  notes?: string | null | undefined;
  agenda?: string | null | undefined;
}

/** The story of older turns, for everyone or for one player and the DM. */
export interface Summary {
  audience: string | null;
  audienceName: string | null;
  text: string;
}

/** What a tool may change, all in the transaction that records its call. */
export interface GameChanges {
  addNote: (text: string) => Promise<void>;
  /** Makes a person known, or changes what is given of one. */
  saveNpc: (npc: Npc) => Promise<void>;
}

/** What Postgres cannot store in a text. */
export const storable = (text: string) => text.toWellFormed().replaceAll('\0', '');

/** JSON without the characters Postgres refuses. */
export const storableJson = (value: unknown): unknown =>
  value === undefined
    ? undefined
    : JSON.parse(JSON.stringify(value), (_key, inner: unknown) => (typeof inner === 'string' ? storable(inner) : inner));

const messageColumns = {
  messageId: playerMessages.messageId,
  authorId: playerMessages.authorId,
  authorName: playerMessages.authorName,
  character: playerMessages.character,
  fromGm: playerMessages.fromGm,
  private: playerMessages.private,
  recap: playerMessages.recap,
  text: playerMessages.text,
};

/**
 * Everything the service keeps of one game. This is the only way to the tables, and every query goes
 * through `mine`, so that nothing of another world or user can be read or changed.
 */
export function gameStore(db: Database, { worldId, userId }: ModuleClient) {
  const game = { worldId, userId };
  const mine = (table: { worldId: PgColumn; userId: PgColumn }, ...conditions: (SQL | undefined)[]) =>
    and(eq(table.worldId, worldId), eq(table.userId, userId), ...conditions);
  const thisTurn = (id: string) => mine(turns, eq(turns.id, id));

  function found<Row>(row: Row | undefined): Row {
    if (!row) throw new Error('There is no such turn in this game');
    return row;
  }

  /** The turns with what was said and what happened in them. */
  async function whole<Row extends { id: string }>(from: Pick<Database, 'select'>, rows: Row[]) {
    if (!rows.length) return [];
    const ids = rows.map(({ id }) => id);
    const happened = await from
      .select({ turnId: events.turnId, event: { kind: events.kind, data: events.data, secret: events.secret, hidden: events.hidden } })
      .from(events)
      .where(mine(events, inArray(events.turnId, ids)))
      .orderBy(asc(events.seq));
    const messages = await from
      .select({ turnId: playerMessages.turnId, message: messageColumns })
      .from(playerMessages)
      .where(mine(playerMessages, inArray(playerMessages.turnId, ids)))
      .orderBy(asc(playerMessages.seq));
    return rows.map((row) => ({
      ...row,
      messages: messages.filter(({ turnId }) => turnId === row.id).map(({ message }) => message),
      events: happened.filter(({ turnId }) => turnId === row.id).map(({ event }) => event),
    }));
  }

  const turnColumns = {
    id: turns.id,
    seq: turns.seq,
    kind: turns.kind,
    privateTo: turns.privateTo,
    attempts: turns.attempts,
    narration: turns.narration,
    gaveUp: turns.gaveUp,
  };

  /** Finished turns that no summary covers. A recap is no part of the story. */
  const story = async (order: SQL, limit: number) => {
    const [covered] = await db.select({ upTo: sql<string | null>`max(${summaries.upTo})` }).from(summaries).where(mine(summaries));
    return db
      .select(turnColumns)
      .from(turns)
      .where(mine(turns, isNotNull(turns.finishedAt), eq(turns.kind, 'play'), gt(turns.seq, Number(covered?.upTo ?? 0))))
      .orderBy(order)
      .limit(limit);
  };
  const thisStep = (turnId: string, step: number) => mine(toolCalls, eq(toolCalls.turnId, turnId), eq(toolCalls.seq, step));
  const thisRoll = (requestId: string) => mine(rollRequests, eq(rollRequests.requestId, requestId));

  /** Finds a turn that can still act, and keeps others from ending it meanwhile. */
  async function actingTurn(tx: Pick<Database, 'select'>, turnId: string) {
    const [turn] = await tx.select({ narration: turns.narration }).from(turns).where(thisTurn(turnId)).for('update');
    if (found(turn).narration !== null) throw new Error('The turn is over');
  }

  return {
    /** Keeps a message. One that is known already changes nothing. */
    async addMessage(message: NewMessage): Promise<void> {
      await db.insert(playerMessages).values({ ...message, ...game }).onConflictDoNothing({
        target: [playerMessages.worldId, playerMessages.userId, playerMessages.messageId],
      });
    },

    /**
     * The turn under way, or a new one for the messages that waited longest: all the public ones, or
     * all the private notes of one player. A request for a recap is answered alone, from what the
     * player may know. Null when nothing waits.
     */
    openTurn: (): Promise<Turn | null> =>
      db.transaction(async (tx) => {
        const [underWay] = await tx.select(turnColumns).from(turns).where(mine(turns, isNull(turns.finishedAt)));
        if (underWay) return (await whole(tx, [underWay]))[0] ?? null;

        const waiting = mine(playerMessages, isNull(playerMessages.turnId));
        const [first] = await tx.select({ ...messageColumns, seq: playerMessages.seq }).from(playerMessages).where(waiting).orderBy(asc(playerMessages.seq)).limit(1);
        if (!first) return null;
        const privateTo = first.private ? first.authorId : null;
        const [turn] = await tx.insert(turns).values({ ...game, privateTo, kind: first.recap ? 'recap' : 'play' }).returning(turnColumns);
        const taken = tx
          .select({ seq: playerMessages.seq })
          .from(playerMessages)
          .where(
            and(
              waiting,
              first.recap ? eq(playerMessages.seq, first.seq) : eq(playerMessages.recap, false),
              eq(playerMessages.private, first.private),
              privateTo === null ? undefined : eq(playerMessages.authorId, privateTo),
            ),
          )
          .orderBy(asc(playerMessages.seq))
          .limit(MESSAGES_PER_TURN);
        await tx.update(playerMessages).set({ turnId: found(turn).id }).where(mine(playerMessages, inArray(playerMessages.seq, taken)));
        return (await whole(tx, [found(turn)]))[0] ?? null;
      }),

    /** Counts an attempt before it is made, so that one that takes the service down counts too. */
    async startAttempt(turnId: string): Promise<number> {
      const [row] = await db
        .update(turns)
        .set({ attempts: sql`${turns.attempts} + 1` })
        .where(thisTurn(turnId))
        .returning({ attempts: turns.attempts });
      return found(row).attempts;
    },

    /** Takes back an attempt that was called off. */
    async returnAttempt(turnId: string): Promise<void> {
      await db.update(turns).set({ attempts: sql`greatest(${turns.attempts} - 1, 0)` }).where(thisTurn(turnId));
    },

    /** Stores the reply before it is posted, and gives the one to post: the first ever stored. */
    saveNarration: async (turnId: string, narration: string, { gaveUp = false } = {}): Promise<string> => {
      await db.update(turns).set({ narration, gaveUp }).where(and(thisTurn(turnId), isNull(turns.narration)));
      const [row] = await db.select({ narration: turns.narration }).from(turns).where(thisTurn(turnId));
      return found(row).narration ?? narration;
    },

    /** Closes a turn whose reply was posted. */
    finishTurn: async (turnId: string): Promise<void> => {
      const [row] = await db
        .update(turns)
        .set({ finishedAt: sql`now()` })
        .where(and(thisTurn(turnId), isNotNull(turns.narration)))
        .returning({ id: turns.id });
      found(row);
    },

    /**
     * Does one step of a turn, once: a repeat of its key gets the first result. The result must
     * survive as JSON. If `change` rejects, nothing it did is kept.
     */
    runStep: (turnId: string, step: Omit<Step, 'result'>, change: (changes: GameChanges) => Promise<unknown>): Promise<unknown> =>
      db.transaction(async (tx) => {
        await actingTurn(tx, turnId);
        const [done] = await tx
          .select({ result: toolCalls.result })
          .from(toolCalls)
          .where(mine(toolCalls, eq(toolCalls.turnId, turnId), eq(toolCalls.key, step.key)));
        if (done?.result) return done.result.value;
        const value = await change({
          addNote: async (text) => {
            await tx.insert(gmNotes).values({ ...game, turnId, text });
          },
          saveNpc: async ({ name, notes, agenda }) => {
            const known = { ...(notes != null && { notes }), ...(agenda != null && { agenda }) };
            await tx
              .insert(npcs)
              .values({ ...game, key: name.trim().toLowerCase(), name: name.trim(), ...known })
              .onConflictDoUpdate({ target: [npcs.worldId, npcs.userId, npcs.key], set: { ...known, updatedAt: sql`clock_timestamp()` } });
          },
        });
        const [row] = await tx
          .insert(toolCalls)
          .values({ ...game, turnId, key: step.key, name: step.name, input: step.input, result: { value } })
          .returning({ result: toolCalls.result });
        return row?.result?.value;
      }),

    /** What a turn has done so far, in order. */
    async steps(turnId: string): Promise<Step[]> {
      const rows = await db
        .select({ key: toolCalls.key, name: toolCalls.name, input: toolCalls.input, result: toolCalls.result })
        .from(toolCalls)
        .where(mine(toolCalls, eq(toolCalls.turnId, turnId), isNotNull(toolCalls.result)))
        .orderBy(asc(toolCalls.seq));
      return rows.map(({ result, ...step }) => ({ ...step, result: result?.value }));
    },

    /**
     * Writes down that a step is about to change something outside the database. A repeat of its key
     * gets the same `seq`, and what was asked for then and came of it if that is known. No `seq` is ever given twice.
     */
    openStep: (turnId: string, step: Omit<Step, 'result'>): Promise<{ seq: number; done?: { value: unknown; input: unknown } }> =>
      db.transaction(async (tx) => {
        await actingTurn(tx, turnId);
        const [known] = await tx
          .select({ seq: toolCalls.seq, input: toolCalls.input, result: toolCalls.result })
          .from(toolCalls)
          .where(mine(toolCalls, eq(toolCalls.turnId, turnId), eq(toolCalls.key, step.key)));
        if (known) return { seq: known.seq, ...(known.result && { done: { value: known.result.value, input: known.input } }) };
        const [row] = await tx.insert(toolCalls).values({ ...game, turnId, key: step.key, name: step.name, input: step.input }).returning({ seq: toolCalls.seq });
        return found(row);
      }),

    /** The steps of a turn that were started and never came to an end, in order. */
    openSteps: (turnId: string): Promise<OpenStep[]> =>
      db
        .select({ seq: toolCalls.seq, key: toolCalls.key, name: toolCalls.name, input: toolCalls.input })
        .from(toolCalls)
        .where(mine(toolCalls, eq(toolCalls.turnId, turnId), isNull(toolCalls.result)))
        .orderBy(asc(toolCalls.seq)),

    /** Records what came of a step and what happened, once, and gives the result that is recorded. */
    closeStep: (turnId: string, step: number, value: unknown, happened: GameEvent[]): Promise<unknown> =>
      db.transaction(async (tx) => {
        const [closed] = await tx
          .update(toolCalls)
          .set({ result: { value } })
          .where(and(thisStep(turnId, step), isNull(toolCalls.result)))
          .returning({ result: toolCalls.result });
        if (closed) {
          if (happened.length) await tx.insert(events).values(happened.map((event) => ({ ...game, turnId, ...event })));
          return closed.result?.value;
        }
        const [known] = await tx.select({ result: toolCalls.result }).from(toolCalls).where(thisStep(turnId, step));
        if (!known?.result) throw new Error('There is no such step in this game');
        return known.result.value;
      }),

    /** Forgets a step that turned out to change nothing. */
    dropStep: async (turnId: string, step: number): Promise<void> => {
      await db.delete(toolCalls).where(and(thisStep(turnId, step), isNull(toolCalls.result)));
    },

    /** Keeps what a player is about to be asked to roll. */
    addRollRequest: async (turnId: string, { requestId, actorId, ...request }: AskedRoll & { requestId: string; actorId: string }): Promise<void> => {
      await db.insert(rollRequests).values({ ...game, turnId, requestId, actorId, request }).onConflictDoNothing();
    },

    /** Notes that the request can be seen, and by whom it may be answered. */
    rollPosted: async (requestId: string, asked: string[]): Promise<void> => {
      await db
        .update(rollRequests)
        .set({ asked, postedAt: sql`now()` })
        .where(and(thisRoll(requestId), isNull(rollRequests.postedAt)));
    },

    /**
     * Takes the answer to a request, once. `whyNot` gives a reason to refuse it. Gives `accepted`, or
     * why it was not. Rejects while it is not known who was asked: it has to come again.
     */
    answerRoll: (
      requestId: string,
      result: RollData,
      whyNot: (open: { actorId: string; asked: string[]; request: AskedRoll }) => string | null,
    ): Promise<string> =>
      db.transaction(async (tx) => {
        const [open] = await tx.select().from(rollRequests).where(thisRoll(requestId)).for('update');
        if (!open || open.closedAt) return 'the request is not open';
        if (!open.asked) throw new Error('The roll request is not confirmed yet');
        const refusal = whyNot({ actorId: open.actorId, asked: open.asked, request: open.request });
        if (refusal !== null) return refusal;
        await tx.update(rollRequests).set({ result, closedAt: sql`now()` }).where(thisRoll(requestId));
        return 'accepted';
      }),

    /** Where a posted request stands, by the clock of the database. */
    async rollStatus(requestId: string): Promise<{ result: RollData | null; closed: boolean; waitedMs: number; typedMs: number | null }> {
      const since = (time: SQL) => sql<string | null>`extract(epoch from clock_timestamp() - ${time}) * 1000`;
      const [request] = await db
        .select({ result: rollRequests.result, closedAt: rollRequests.closedAt, asked: rollRequests.asked, postedAt: rollRequests.postedAt, waited: since(sql`${rollRequests.postedAt}`) })
        .from(rollRequests)
        .where(thisRoll(requestId));
      if (!request) throw new Error('There is no such roll request in this game');
      const { asked, postedAt } = request;
      const [typed] =
        asked?.length && postedAt
          ? await db
              .select({ ms: since(sql`min(${playerMessages.createdAt})`) })
              .from(playerMessages)
              .where(mine(playerMessages, isNull(playerMessages.turnId), inArray(playerMessages.authorId, asked), sql`${playerMessages.createdAt} > (select ${rollRequests.postedAt} from ${rollRequests} where ${thisRoll(requestId)})`))
          : [];
      return {
        result: request.result,
        closed: request.closedAt !== null,
        waitedMs: Number(request.waited ?? 0),
        typedMs: typed?.ms == null ? null : Number(typed.ms),
      };
    },

    /** Gives a request up, unless it was answered at the last moment: that answer is given then. */
    async closeRoll(requestId: string): Promise<RollData | null> {
      await db.update(rollRequests).set({ closedAt: sql`now()` }).where(and(thisRoll(requestId), isNull(rollRequests.closedAt)));
      const [row] = await db.select({ result: rollRequests.result }).from(rollRequests).where(thisRoll(requestId));
      return row?.result ?? null;
    },

    /** The latest finished turns that are in no summary, oldest first. */
    async history(limit: number): Promise<Turn[]> {
      const rows = await story(desc(turns.seq), limit);
      return whole(db, rows.reverse());
    },

    /** The latest of the DM's notes, oldest first. */
    async notes(limit: number): Promise<string[]> {
      const rows = await db.select({ text: gmNotes.text }).from(gmNotes).where(mine(gmNotes)).orderBy(desc(gmNotes.seq)).limit(limit);
      return rows.reverse().map(({ text }) => text);
    },

    /** The first finished turns that are in no summary. */
    unsummarised: async (limit: number): Promise<Turn[]> => whole(db, await story(asc(turns.seq), limit)),

    /** Those who were changed last, the latest at the end. */
    async npcs(limit: number): Promise<Npc[]> {
      const rows = await db
        .select({ name: npcs.name, notes: npcs.notes, agenda: npcs.agenda })
        .from(npcs)
        .where(mine(npcs))
        .orderBy(desc(npcs.updatedAt), desc(npcs.seq))
        .limit(limit);
      return rows.reverse();
    },

    /** The latest summary for everyone, and for each player who has one. */
    summaries: (): Promise<Summary[]> =>
      db
        .selectDistinctOn([summaries.audience], { audience: summaries.audience, audienceName: summaries.audienceName, text: summaries.text })
        .from(summaries)
        .where(mine(summaries))
        .orderBy(summaries.audience, desc(summaries.upTo)),

    /** Stores the summaries of the turns up to `upTo`, all or none. From then on they stand for those turns. */
    saveSummaries: async (upTo: number, texts: Summary[]): Promise<void> => {
      await db.insert(summaries).values(texts.map((summary) => ({ ...game, upTo, ...summary }))).onConflictDoNothing();
    },

    async recordUsage(turnId: string, purpose: 'play' | 'recap' | 'summary', provider: string, usage: TokenCounts): Promise<void> {
      await db.insert(tokenUsage).values({ ...game, turnId, purpose, provider, ...usage });
    },
  };
}

export type GameStore = ReturnType<typeof gameStore>;
