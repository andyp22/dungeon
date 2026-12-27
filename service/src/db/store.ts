import { type SQL, and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { ModuleClient } from '../bridge/server';
import type { TokenCounts } from '../dm/providers/types';
import type { Database } from './client';
import { gmNotes, playerMessages, tokenUsage, toolCalls, turns } from './schema';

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
  text: string;
}

export interface Turn {
  id: string;
  /** Whose private note this turn answers, or null when it is public. */
  privateTo: string | null;
  attempts: number;
  narration: string | null;
  gaveUp: boolean;
  messages: NewMessage[];
}

export interface Step {
  key: string;
  name: string;
  input: unknown;
  result: unknown;
}

/** What a tool may change, all in the transaction that records its call. */
export interface GameChanges {
  addNote: (text: string) => Promise<void>;
}

/** What Postgres cannot store in a text. */
export const storable = (text: string) => text.toWellFormed().replaceAll('\0', '');

const messageColumns = {
  messageId: playerMessages.messageId,
  authorId: playerMessages.authorId,
  authorName: playerMessages.authorName,
  character: playerMessages.character,
  fromGm: playerMessages.fromGm,
  private: playerMessages.private,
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

  async function withMessages<Row extends { id: string }>(from: Pick<Database, 'select'>, rows: Row[]) {
    if (!rows.length) return [];
    const messages = await from
      .select({ turnId: playerMessages.turnId, message: messageColumns })
      .from(playerMessages)
      .where(mine(playerMessages, inArray(playerMessages.turnId, rows.map(({ id }) => id))))
      .orderBy(asc(playerMessages.seq));
    return rows.map((row) => ({
      ...row,
      messages: messages.filter(({ turnId }) => turnId === row.id).map(({ message }) => message),
    }));
  }

  const turnColumns = {
    id: turns.id,
    privateTo: turns.privateTo,
    attempts: turns.attempts,
    narration: turns.narration,
    gaveUp: turns.gaveUp,
  };

  return {
    /** Keeps a message. One that is known already changes nothing. */
    async addMessage(message: NewMessage): Promise<void> {
      await db.insert(playerMessages).values({ ...message, ...game }).onConflictDoNothing({
        target: [playerMessages.worldId, playerMessages.userId, playerMessages.messageId],
      });
    },

    /**
     * The turn under way, or a new one for the messages that waited longest: all the public ones, or
     * all the private notes of one player. Null when nothing waits.
     */
    openTurn: (): Promise<Turn | null> =>
      db.transaction(async (tx) => {
        const [underWay] = await tx.select(turnColumns).from(turns).where(mine(turns, isNull(turns.finishedAt)));
        if (underWay) return (await withMessages(tx, [underWay]))[0] ?? null;

        const waiting = mine(playerMessages, isNull(playerMessages.turnId));
        const [first] = await tx.select(messageColumns).from(playerMessages).where(waiting).orderBy(asc(playerMessages.seq)).limit(1);
        if (!first) return null;
        const privateTo = first.private ? first.authorId : null;
        const [turn] = await tx.insert(turns).values({ ...game, privateTo }).returning(turnColumns);
        const taken = tx
          .select({ seq: playerMessages.seq })
          .from(playerMessages)
          .where(
            and(
              waiting,
              eq(playerMessages.private, first.private),
              privateTo === null ? undefined : eq(playerMessages.authorId, privateTo),
            ),
          )
          .orderBy(asc(playerMessages.seq))
          .limit(MESSAGES_PER_TURN);
        await tx.update(playerMessages).set({ turnId: found(turn).id }).where(mine(playerMessages, inArray(playerMessages.seq, taken)));
        return (await withMessages(tx, [found(turn)]))[0] ?? null;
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
        const [turn] = await tx.select({ narration: turns.narration }).from(turns).where(thisTurn(turnId)).for('update');
        if (found(turn).narration !== null) throw new Error('The turn is over');
        const [done] = await tx
          .select({ result: toolCalls.result })
          .from(toolCalls)
          .where(mine(toolCalls, eq(toolCalls.turnId, turnId), eq(toolCalls.key, step.key)));
        if (done) return done.result.value;
        const value = await change({
          addNote: async (text) => {
            await tx.insert(gmNotes).values({ ...game, turnId, text });
          },
        });
        const [row] = await tx
          .insert(toolCalls)
          .values({ ...game, turnId, key: step.key, name: step.name, input: step.input, result: { value } })
          .returning({ result: toolCalls.result });
        return row?.result.value;
      }),

    /** What a turn has done so far, in order. */
    async steps(turnId: string): Promise<Step[]> {
      const rows = await db
        .select({ key: toolCalls.key, name: toolCalls.name, input: toolCalls.input, result: toolCalls.result })
        .from(toolCalls)
        .where(mine(toolCalls, eq(toolCalls.turnId, turnId)))
        .orderBy(asc(toolCalls.seq));
      return rows.map(({ result, ...step }) => ({ ...step, result: result.value }));
    },

    /** The latest finished turns, oldest first. */
    async history(limit: number): Promise<Turn[]> {
      const rows = await db
        .select(turnColumns)
        .from(turns)
        .where(mine(turns, isNotNull(turns.finishedAt)))
        .orderBy(desc(turns.seq))
        .limit(limit);
      return withMessages(db, rows.reverse());
    },

    /** The latest of the DM's notes, oldest first. */
    async notes(limit: number): Promise<string[]> {
      const rows = await db.select({ text: gmNotes.text }).from(gmNotes).where(mine(gmNotes)).orderBy(desc(gmNotes.seq)).limit(limit);
      return rows.reverse().map(({ text }) => text);
    },

    async recordUsage(turnId: string, provider: string, usage: TokenCounts): Promise<void> {
      await db.insert(tokenUsage).values({ ...game, turnId, provider, ...usage });
    },
  };
}

export type GameStore = ReturnType<typeof gameStore>;
