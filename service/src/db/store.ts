import { type Dungeon, GENERATOR, type Layout, layOut } from '@dungeon/mapgen';
import type { Fight, PlayerAction, RollData, RollLacks, Square } from '@dungeon/shared';
import { randomBytes } from 'node:crypto';
import { type SQL, and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { BookSection } from '../adventure/reading';
import type { MapRow, Shown } from '../adventure/versions';
import type { ModuleClient } from '../bridge/server';
import { current, fightKey, roundBefore, roundOf, waitsForPlayer } from '../dm/fight';
import { type ChapterDetail, type ChapterPlan, type Clue, type Draft, type Encounter, type Goal, type Outline, type PaintShape, type Plan, emptyDraft, nameKey } from '../dm/plan';
import type { Agreement } from '../dm/campaign';
import type { TokenCounts } from '../dm/providers/types';
import type { AskedRoll, Verdict } from '../dm/rolls';
import type { KnownOfMap } from '../maps/book-walls';
import { type Prepared, knownOf } from '../prepare/prepared';
import type { OfBook } from '../maps/library';
import type { Database } from './client';
import { type TurnKind, adventureFiles, adventureMaps, adventureSections, adventures, campaigns, chapters, clues, drawnMaps, encounters, events, gmNotes, mapFiles, mapWishes, marksNow, npcs, places, playerActions, playerMessages, rollRequests, summaries, tokenUsage, toolCalls, turns } from './schema';

/** What waits beyond this is left to the next turn. */
export const MESSAGES_PER_TURN = 20;
/** How many turns in a row the DM may play without a word from a player, and how many of them on one fighter's turn. */
const MAX_ALONE = 40;
const MAX_ALONE_ON_ONE = 2;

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

/** Something a person did in Foundry on their own. Their client says so. */
export interface DoneAction {
  /** Foundry's id of the chat message, or one the module made up. */
  actionId: string;
  authorId: string;
  authorName: string;
  fromGm: boolean;
  creatureId: string;
  creatureName: string;
  /** The other players have not seen it. */
  private: boolean;
  action: PlayerAction;
  /** Whose turn of a fight it was then. */
  fight: string | null;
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
  /** Whose turn of a fight it was when this turn began. */
  fight: string | null;
  /** The DM goes on with a fight by itself. */
  continues: boolean;
  /** The DM opens the first scene of a campaign that was just planned. */
  opening: boolean;
  messages: NewMessage[];
  actions: DoneAction[];
  events: GameEvent[];
}

export interface Step {
  key: string;
  name: string;
  input: unknown;
  result: unknown;
}

/** What an earlier turn did. */
export type SettledStep = Step & { private: boolean };

/** One turn: what players did in Foundry that it was told of, and what the DM did. */
export interface Exchange {
  actions: DoneAction[];
  steps: Step[];
}

/** A step that was started and has no result yet. */
export type OpenStep = Omit<Step, 'result'> & { seq: number };

export interface Npc {
  name: string;
  notes?: string | null | undefined;
  agenda?: string | null | undefined;
}

/** What the DM knows of a hex or a named place. */
export interface KnownPlace {
  name?: string | null | undefined;
  hex?: Square | null | undefined;
  /** The map a hex is counted on. */
  map?: { id: string; name: string } | null | undefined;
  holds: string;
}

/** A note of the DM's, with the turn that saved it. */
export interface Note {
  turnId: string;
  text: string;
}

/** The story of older turns, for everyone or for one player and the DM. */
export interface Summary {
  audience: string | null;
  audienceName: string | null;
  text: string;
}

export interface Campaign {
  agreement: Agreement;
  /** A plan is wanted and not made yet. */
  planRequested: boolean;
  /** There is a plan. */
  planned: boolean;
  /** It runs an imported adventure. */
  book: boolean;
}

/** A plan as it is kept. */
export interface SavedPlan {
  goal: Goal;
  outline: Omit<Outline, 'chapters'>;
  chapters: (Outline['chapters'][number] & { number: number; detail: ChapterDetail | null; ending: string | null })[];
  clues: (Clue & { found: boolean })[];
  encounters: (Encounter & { chapter: number })[];
}

/** What came of ending a chapter. */
export type ChapterEnd =
  /** The plan of the next one is asked for. */
  | { outcome: 'next' }
  /** It was the last. */
  | { outcome: 'over' }
  /** It had ended already. */
  | { outcome: 'already' }
  | { outcome: 'refused'; why: string };

/** A map that a plan wants painted. What it shows is secret. */
export interface MapWish {
  /** Random: the painted picture is kept under it. */
  name: string;
  picture: string;
  shape: PaintShape;
  /** A painter may have been asked for it. */
  started: boolean;
  generationId: string | null;
  painted: PaintedPicture | null;
}

export interface PaintedPicture {
  file: string;
  columns: number;
  rows: number;
}

/** A dungeon the DM described. It is secret until it is shown. */
export interface DrawnMap {
  /** Random: the picture is put into Foundry under it. */
  name: string;
  spec: Dungeon;
  seed: string;
  layout: Layout;
}

/** The id of a drawn map among the maps of the library. */
export const drawnId = (name: string) => `drawn:${name}`;

/** The id of a painted map among the maps of the library. */
export const paintedId = (name: string) => `painted:${name}`;

/** A map of the book that players may be shown. The words are for the DM. */
export type BookMap = Pick<MapRow, 'hash' | 'place' | 'description' | 'gridDrawn'> & { shown: Shown | null; prepared: Prepared | null };

/** Of a map of the book that the user prepared, all but the scene. It is for the DM alone. */
export interface PreparedMap extends Pick<Prepared, 'also' | 'known'> {
  hash: string;
}

/** The id of a map of the book among the maps of the library. */
export const bookId = (hash: string) => `book:${hash.slice(0, 16)}`;

/** Whether a wish may be painted: `go`, or why it may not. */
export type PaintStart = 'go' | 'painted' | 'recorded' | 'started' | 'unknown';

/**
 * The games that have a map wished for. The one query without a world and user, on purpose: only the
 * command of the machine's owner uses it, on their own machine. That has to name a game before it can
 * ask for anything of it, and has no other way to learn the DM user's id. It gives the ids and
 * nothing else of any game, and every query for what a game holds stays scoped.
 */
export const gamesWithWishes = (db: Database): Promise<ModuleClient[]> =>
  db.selectDistinct({ worldId: mapWishes.worldId, userId: mapWishes.userId }).from(mapWishes).orderBy(asc(mapWishes.worldId), asc(mapWishes.userId));

/** What a tool may change, all in the transaction that records its call. */
export interface GameChanges {
  addNote: (text: string) => Promise<void>;
  /** Makes a person known, or changes what is given of one. */
  saveNpc: (npc: Npc) => Promise<void>;
  /** In place of what was known of that hex or name. */
  savePlace: (place: KnownPlace) => Promise<void>;
  /** Starts the campaign of this game, with its book if one was agreed, and asks for its plan. Nothing changes if there is one (false) or the book was not imported. */
  startCampaign: (agreement: Agreement) => Promise<boolean | 'unknown book'>;
  /** Marks a clue as found. If there is none of that name, gives the names there are. */
  findClue: (name: string) => Promise<{ found: true } | { found: false; clues: string[] }>;
  /** Ends the chapter now, if it is that one. Doing it again changes nothing. */
  completeChapter: (number: number, ending: string) => Promise<ChapterEnd>;
  /** Asks again for the plan of a campaign, or of its chapter now, that has none. False, and nothing changes, if there is nothing to ask for. */
  requestPlan: () => Promise<boolean>;
  /** Keeps a drawn map and gives the name made up for it. */
  addDrawnMap: (map: Omit<DrawnMap, 'name'>) => Promise<string>;
  /** Has the fight wait for a player after this turn. */
  pauseFight: () => Promise<void>;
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

const actionColumns = {
  actionId: playerActions.actionId,
  authorId: playerActions.authorId,
  authorName: playerActions.authorName,
  fromGm: playerActions.fromGm,
  creatureId: playerActions.creatureId,
  creatureName: playerActions.creatureName,
  private: playerActions.private,
  action: playerActions.action,
  fight: playerActions.fight,
};
/** What the DM has to react to in a fight. A move alone can wait. */
const significant = sql`${playerActions.action} ->> 'kind' in ('use', 'roll')`;
/** What was done when this card stood in the chat already. Never told by the time: the clock of the database can jump. */
const afterCard = (requestId: string) => sql`${playerActions.action} -> 'cards' @> ${JSON.stringify([requestId])}::jsonb`;
/** What no turn has been told of, and should be. */
const waiting = and(isNull(playerActions.turnId), isNull(playerActions.forCard));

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
    const done = await from
      .select({ turnId: playerActions.turnId, action: actionColumns })
      .from(playerActions)
      .where(mine(playerActions, inArray(playerActions.turnId, ids)))
      .orderBy(asc(playerActions.seq));
    return rows.map((row) => ({
      ...row,
      actions: done.filter(({ turnId }) => turnId === row.id).map(({ action }) => action),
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
    fight: turns.fight,
    continues: turns.continues,
    opening: turns.opening,
  };

  /** Milliseconds since the last thing a player did that waits for an answer, or null. */
  async function quietFor(from: Pick<Database, 'select'>): Promise<number | null> {
    const [last] = await from
      .select({ ms: sql<string | null>`extract(epoch from clock_timestamp() - max(${playerActions.createdAt})) * 1000` })
      .from(playerActions)
      .where(mine(playerActions, waiting, significant));
    return last?.ms == null ? null : Number(last.ms);
  }

  /** Whether the DM plays on without having heard from a player. */
  async function mayGoOn(from: Pick<Database, 'select'>, fight: Fight): Promise<boolean> {
    const fighter = current(fight);
    if (!fighter || waitsForPlayer(fighter)) return false;
    const before = await from
      .select({ fight: turns.fight, continues: turns.continues, paused: turns.paused, gaveUp: turns.gaveUp })
      .from(turns)
      .where(mine(turns, eq(turns.kind, 'play')))
      .orderBy(desc(turns.seq))
      .limit(MAX_ALONE);
    if (before[0]?.paused || before[0]?.gaveUp) return false;
    const heard = before.findIndex(({ continues }) => !continues);
    const alone = heard < 0 ? before : before.slice(0, heard);
    return alone.length < MAX_ALONE && alone.filter((turn) => turn.fight === fightKey(fight)).length < MAX_ALONE_ON_ONE;
  }

  /** Gives a turn what players did and nobody has been told of. In private, only what that player did in private. */
  const claimable = (privateTo: string | null) => (privateTo === null ? undefined : and(eq(playerActions.private, true), eq(playerActions.authorId, privateTo)));
  const take = (tx: Pick<Database, 'update'>, turn: { id: string; privateTo: string | null }, ids?: string[]) =>
    tx
      .update(playerActions)
      .set({ turnId: turn.id })
      .where(mine(playerActions, waiting, claimable(turn.privateTo), ids && inArray(playerActions.actionId, ids)));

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

  /** Makes a person known, or changes what is given of one. */
  async function savePerson(into: Pick<Database, 'insert'>, { name, notes, agenda }: Npc) {
    const known = { ...(notes != null && { notes }), ...(agenda != null && { agenda }) };
    await into
      .insert(npcs)
      .values({ ...game, key: nameKey(name), name: name.trim(), ...known })
      .onConflictDoUpdate({ target: [npcs.worldId, npcs.userId, npcs.key], set: { ...known, updatedAt: sql`clock_timestamp()` } });
  }

  async function savePlaceOf(into: Pick<Database, 'select' | 'insert' | 'delete'>, { name, hex, map, holds }: KnownPlace) {
    const known = { holds, ...(name != null && { name: name.trim() }), ...(hex && { col: hex.col, row: hex.row, map: map?.id, mapName: map?.name }) };
    let key = hex ? `${map?.id ?? ''}:${hex.col},${hex.row}` : nameKey(name ?? '');
    if (hex && name != null) {
      // What was kept of it by its name alone is this place.
      await into.delete(places).where(mine(places, eq(places.key, nameKey(name))));
    } else if (!hex) {
      const onMaps = await into.select({ key: places.key, name: places.name }).from(places).where(mine(places, isNotNull(places.col)));
      key = onMaps.find((each) => each.name !== null && nameKey(each.name) === key)?.key ?? key;
    }
    await into
      .insert(places)
      .values({ ...game, key, ...known })
      .onConflictDoUpdate({ target: [places.worldId, places.userId, places.key], set: { ...known, updatedAt: sql`clock_timestamp()` } });
  }

  /** The chapter now: the first that has not ended. Undefined once the campaign is over. */
  async function chapterNow(from: Pick<Database, 'select'>) {
    const [now] = await from
      .select({ number: chapters.number, detail: chapters.detail })
      .from(chapters)
      .where(mine(chapters, isNull(chapters.ending)))
      .orderBy(asc(chapters.number))
      .limit(1);
    return now;
  }

  /** Splits what the encounters of a chapter wish to have painted off them, and keeps it. */
  async function saveEncounters(tx: Pick<Database, 'insert'>, chapter: number, planned: readonly Encounter[]) {
    if (!planned.length) return;
    const rows = [];
    for (const { draw, drawSeed, ...encounter } of planned) {
      // What is to be painted is kept apart, below.
      delete encounter.paint;
      // A map to be drawn is kept like any other, and is that of its encounter.
      const drawn = draw && drawSeed !== undefined && encounter.mapId === undefined
        ? drawnId(await addDrawnMap(tx, { spec: draw, seed: drawSeed, layout: layOut(draw, drawSeed) }))
        : undefined;
      rows.push({ ...game, chapter, key: nameKey(encounter.name), ...encounter, ...(drawn !== undefined && { mapId: drawn }) });
    }
    await tx.insert(encounters).values(rows);
    const wished = planned.flatMap(({ name, paint, mapId }) =>
      paint && mapId === undefined ? [{ ...game, chapter, key: nameKey(name), name: randomBytes(16).toString('hex'), ...paint }] : []);
    // A wish that was begun keeps its place, as it may have been paid for.
    if (wished.length) await tx.insert(mapWishes).values(wished).onConflictDoNothing({ target: [mapWishes.worldId, mapWishes.userId, mapWishes.chapter, mapWishes.key] });
  }

  async function addDrawnMap(into: Pick<Database, 'insert'>, map: Omit<DrawnMap, 'name'>): Promise<string> {
    const name = randomBytes(16).toString('hex');
    await into.insert(drawnMaps).values({ ...game, name, generator: GENERATOR, ...map });
    return name;
  }

  const thisWish = (name: string) => mine(mapWishes, eq(mapWishes.name, name));
  /** Those of the chapter now or later that have no picture yet. */
  const toPaint = async () => {
    const now = await chapterNow(db);
    return and(isNull(mapWishes.file), now ? gte(mapWishes.chapter, now.number) : sql`false`);
  };

  /** The campaign, held until the transaction ends. */
  async function heldCampaign(tx: Pick<Database, 'select'>) {
    const [row] = await tx.select({ goal: campaigns.goal, planRequestedAt: campaigns.planRequestedAt }).from(campaigns).where(mine(campaigns)).for('update');
    return row;
  }

  return {
    /** Keeps a message. One that is known already changes nothing. */
    async addMessage(message: NewMessage): Promise<void> {
      await db.insert(playerMessages).values({ ...message, ...game }).onConflictDoNothing({
        target: [playerMessages.worldId, playerMessages.userId, playerMessages.messageId],
      });
    },

    /**
     * The turn under way, or, if a campaign waits to be planned, one that plans it, and else a new
     * one for the messages that waited longest: all the public ones, or
     * all the private notes of one player. A request for a recap is answered alone, from what the
     * player may know. With nobody waiting, a fight goes on by itself while it is the turn of one the
     * DM plays, and what a player did in Foundry is answered after `settleMs` without more of it.
     * Null when there is nothing to do.
     */
    openTurn: ({ fight = null, settleMs = 0 }: { fight?: Fight | null; settleMs?: number } = {}): Promise<Turn | null> =>
      db.transaction(async (tx) => {
        const [underWay] = await tx.select(turnColumns).from(turns).where(mine(turns, isNull(turns.finishedAt)));
        if (underWay) return (await whole(tx, [underWay]))[0] ?? null;

        const [unplanned] = await tx.select({ seq: campaigns.seq }).from(campaigns).where(mine(campaigns, isNotNull(campaigns.planRequestedAt)));
        if (unplanned) {
          const [turn] = await tx.insert(turns).values({ ...game, kind: 'plan' }).returning(turnColumns);
          return (await whole(tx, [found(turn)]))[0] ?? null;
        }

        const waiting = mine(playerMessages, isNull(playerMessages.turnId));
        const [first] = await tx.select({ ...messageColumns, seq: playerMessages.seq }).from(playerMessages).where(waiting).orderBy(asc(playerMessages.seq)).limit(1);
        // A new campaign is opened by the first turn that everyone reads, whether or not anyone has written.
        const [due] = await tx.select({ seq: campaigns.seq }).from(campaigns).where(mine(campaigns, eq(campaigns.openingDue, true)));
        const opening = due !== undefined && !first?.private && !first?.recap;
        // Unasked only once: after a turn that gave up on it, a player has to ask for something first.
        const unasked = opening && !first && !(await tx.select({ seq: turns.seq }).from(turns).where(mine(turns, eq(turns.opening, true))).limit(1)).length;
        if (unasked) {
          const [turn] = await tx.insert(turns).values({ ...game, opening, fight: fightKey(fight) }).returning(turnColumns);
          await take(tx, found(turn));
          return (await whole(tx, [found(turn)]))[0] ?? null;
        }
        if (!first) {
          if (!fight) return null;
          const continues = await mayGoOn(tx, fight);
          if (!continues && ((await quietFor(tx)) ?? -1) < settleMs) return null;
          const [turn] = await tx.insert(turns).values({ ...game, fight: fightKey(fight), continues, opening }).returning(turnColumns);
          await take(tx, found(turn));
          return (await whole(tx, [found(turn)]))[0] ?? null;
        }
        const privateTo = first.private ? first.authorId : null;
        const [turn] = await tx.insert(turns).values({ ...game, privateTo, kind: first.recap ? 'recap' : 'play', fight: fightKey(fight), opening }).returning(turnColumns);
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
        if (!first.recap) await take(tx, found(turn));
        return (await whole(tx, [found(turn)]))[0] ?? null;
      }),

    /** Keeps what a player did in Foundry. One that is known already changes nothing. */
    async addAction(action: DoneAction): Promise<void> {
      await db.insert(playerActions).values({ ...action, ...game }).onConflictDoNothing({
        target: [playerActions.worldId, playerActions.userId, playerActions.actionId],
      });
    },

    /**
     * What players did in Foundry that belongs to this turn or could be claimed by it. `elsewhere` is
     * what everyone has seen and a public turn has still to settle, for a private turn to know of.
     */
    async actionsFor(turnId: string): Promise<{ own: DoneAction[]; elsewhere: DoneAction[] }> {
      const [turn] = await db.select({ privateTo: turns.privateTo }).from(turns).where(thisTurn(turnId));
      const { privateTo } = found(turn);
      const list = (condition: SQL | undefined) => db.select(actionColumns).from(playerActions).where(mine(playerActions, condition)).orderBy(asc(playerActions.seq));
      return {
        own: await list(or(eq(playerActions.turnId, turnId), and(waiting, claimable(privateTo)))),
        elsewhere: privateTo === null ? [] : await list(and(waiting, eq(playerActions.private, false))),
      };
    },

    /** What finished turns did in these rounds, each named by a turn in it, and what players did then that those turns were told of. */
    async settledInRound(turnId: string, keys: (string | null)[]): Promise<{ steps: SettledStep[]; actions: DoneAction[] }> {
      const rounds = [...new Set(keys.filter((key) => key !== null).map(roundOf))];
      if (!rounds.length) return { steps: [], actions: [] };
      const within = (column: PgColumn) => or(...rounds.map((round) => sql`starts_with(${column}, ${`${round}:`})`));
      const steps = await db
        .select({ key: toolCalls.key, name: toolCalls.name, input: toolCalls.input, result: toolCalls.result, privateTo: turns.privateTo })
        .from(toolCalls)
        .innerJoin(turns, and(eq(turns.id, toolCalls.turnId), mine(turns, isNotNull(turns.finishedAt), ne(turns.id, turnId), within(turns.fight))))
        .where(mine(toolCalls, isNotNull(toolCalls.result)))
        .orderBy(asc(toolCalls.seq));
      const actions = await db
        .select(actionColumns)
        .from(playerActions)
        .where(mine(playerActions, isNotNull(playerActions.turnId), ne(playerActions.turnId, turnId), within(playerActions.fight)))
        .orderBy(asc(playerActions.seq));
      return { steps: steps.map(({ result, privateTo, ...step }) => ({ ...step, result: result?.value, private: privateTo !== null })), actions };
    },

    /**
     * The finished turns of these rounds and the rounds just before them, in order, and then this
     * turn as it stands. The round before counts too, as a player may be slower than the fight.
     */
    async exchanges(turnId: string, keys: (string | null)[]): Promise<Exchange[]> {
      const rounds = [...new Set(keys.filter((key) => key !== null).flatMap((key) => [roundOf(key), roundBefore(key)]))];
      const past = rounds.length
        ? await db
            .select({ id: turns.id })
            .from(turns)
            .where(mine(turns, isNotNull(turns.finishedAt), ne(turns.id, turnId), or(...rounds.map((round) => sql`starts_with(${turns.fight}, ${`${round}:`})`))))
            .orderBy(asc(turns.seq))
        : [];
      const ids = [...past.map(({ id }) => id), turnId];
      const steps = await db
        .select({ turnId: toolCalls.turnId, step: { key: toolCalls.key, name: toolCalls.name, input: toolCalls.input }, result: toolCalls.result })
        .from(toolCalls)
        .where(mine(toolCalls, inArray(toolCalls.turnId, ids), isNotNull(toolCalls.result)))
        .orderBy(asc(toolCalls.seq));
      const actions = await db.select({ turnId: playerActions.turnId, action: actionColumns }).from(playerActions).where(mine(playerActions, inArray(playerActions.turnId, ids))).orderBy(asc(playerActions.seq));
      return ids.map((id) => ({
        actions: actions.filter(({ turnId: of }) => of === id).map(({ action }) => action),
        steps: steps.filter(({ turnId: of }) => of === id).map(({ step, result }) => ({ ...step, result: result?.value })),
      }));
    },

    /** Claims what players did in Foundry for this turn, all of it or some, and gives all that it has. Claim only what the model is told of. */
    async takeActions(turnId: string, ids?: string[]): Promise<DoneAction[]> {
      const [turn] = await db.select({ id: turns.id, privateTo: turns.privateTo }).from(turns).where(thisTurn(turnId));
      await take(db, found(turn), ids);
      return db.select(actionColumns).from(playerActions).where(mine(playerActions, eq(playerActions.turnId, turnId))).orderBy(asc(playerActions.seq));
    },

    /** How long until what players did has settled, or null if nothing waits for an answer. */
    async settlesIn(settleMs: number): Promise<number | null> {
      const quiet = await quietFor(db);
      return quiet === null ? null : Math.max(0, settleMs - quiet);
    },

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

    /** Closes a turn whose reply was posted. One that opened the campaign, and did not give up, has done so for good. */
    finishTurn: (turnId: string): Promise<void> =>
      db.transaction(async (tx) => {
        const [row] = await tx
          .update(turns)
          .set({ finishedAt: sql`now()` })
          .where(and(thisTurn(turnId), isNotNull(turns.narration)))
          .returning({ opening: turns.opening, gaveUp: turns.gaveUp });
        const { opening, gaveUp } = found(row);
        if (opening && !gaveUp) await tx.update(campaigns).set({ openingDue: false }).where(mine(campaigns));
      }),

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
          startCampaign: async (agreement) => {
            let book: string | undefined;
            if (agreement.book !== undefined) {
              const [adventure] = await tx.select({ key: adventures.key }).from(adventures).where(eq(adventures.key, nameKey(storable(agreement.book))));
              if (!adventure) return 'unknown book';
              book = adventure.key;
            }
            const started = await tx
              .insert(campaigns)
              .values({ ...game, agreement, book, planRequestedAt: sql`now()` })
              .onConflictDoNothing({ target: [campaigns.worldId, campaigns.userId] })
              .returning({ seq: campaigns.seq });
            return started.length > 0;
          },
          addNote: async (text) => {
            await tx.insert(gmNotes).values({ ...game, turnId, text });
          },
          addDrawnMap: (map) => addDrawnMap(tx, map),
          pauseFight: async () => {
            await tx.update(turns).set({ paused: true }).where(thisTurn(turnId));
          },
          saveNpc: (npc) => savePerson(tx, npc),
          savePlace: (place) => savePlaceOf(tx, place),
          requestPlan: async () => {
            const campaign = await heldCampaign(tx);
            if (!campaign || campaign.planRequestedAt) return false;
            if (campaign.goal) {
              const now = await chapterNow(tx);
              if (!now || now.detail) return false;
            }
            await tx.update(campaigns).set({ planRequestedAt: sql`now()` }).where(mine(campaigns));
            return true;
          },
          findClue: async (name) => {
            const marked = await tx.update(clues).set({ found: true }).where(mine(clues, eq(clues.key, nameKey(name)))).returning({ seq: clues.seq });
            if (marked.length) return { found: true };
            const known = await tx.select({ name: clues.name }).from(clues).where(mine(clues)).orderBy(asc(clues.seq));
            return { found: false, clues: known.map((clue) => clue.name) };
          },
          completeChapter: async (number, ending) => {
            const campaign = await heldCampaign(tx);
            if (!campaign?.goal) return { outcome: 'refused', why: 'there is no plan' };
            const now = await chapterNow(tx);
            if (!now || number < now.number) return { outcome: 'already' };
            if (number > now.number) return { outcome: 'refused', why: `the chapter now is ${now.number}` };
            // So that one turn cannot end two, however it is tried again.
            if (campaign.planRequestedAt) return { outcome: 'refused', why: `chapter ${now.number} is still to be planned` };
            await tx.update(chapters).set({ ending }).where(mine(chapters, eq(chapters.number, number)));
            if (!(await chapterNow(tx))) return { outcome: 'over' };
            // A draft that is left is that of the chapter that ended.
            await tx.update(campaigns).set({ planRequestedAt: sql`now()`, draft: null }).where(mine(campaigns));
            return { outcome: 'next' };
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
        .set({ asked, postedAt: sql`now()`, postedAfter: sql`(select coalesce(max(${playerMessages.seq}), 0) from ${playerMessages} where ${mine(playerMessages)})` })
        .where(and(thisRoll(requestId), isNull(rollRequests.postedAt)));
    },

    /**
     * Takes the answer to a request, once. `whyNot` gives a reason to refuse it. Gives `accepted`, or
     * why it was not. Rejects while it is not known who was asked: it has to come again.
     */
    answerRoll: (
      requestId: string,
      result: RollData[],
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

    /**
     * Takes a roll that a player made on the sheet as the answer to the first of these requests that
     * it fits, once: the same message again is known. If it fits none and one refuses it, it is
     * `held`: kept with that request, so that it is not taken for something the player did on their
     * own. The use of the item goes with it, as the sheet posts that before its roll. Rejects while it
     * is not known who was asked.
     */
    answerFromSheet: (
      done: DoneAction & { action: Extract<PlayerAction, { kind: 'roll' }> },
      requestIds: string[],
      judge: (open: { actorId: string; asked: string[]; request: AskedRoll }) => Verdict,
    ): Promise<{ answered: boolean; held: boolean; refusals: string[] }> =>
      db.transaction(async (tx) => {
        const { actionId, action: { rolls, item } } = done;
        const refusals: string[] = [];
        const [before] = await tx.select({ id: rollRequests.requestId }).from(rollRequests).where(mine(rollRequests, eq(rollRequests.answeredBy, actionId)));
        if (before) return { answered: true, held: false, refusals };
        const keepUse = async (requestId: string, { actorId, asked }: { actorId: string; asked: string[] }) => {
          if (item === null) return;
          await tx.update(playerActions).set({ forCard: requestId }).where(mine(
            playerActions, waiting, eq(playerActions.creatureId, actorId), inArray(playerActions.authorId, asked), afterCard(requestId),
            sql`${playerActions.action} ->> 'kind' = 'use'`, sql`${playerActions.action} ->> 'item' = ${item}`,
          ));
        };
        let refusedBy: { requestId: string; actorId: string; asked: string[] } | undefined;
        for (const requestId of requestIds) {
          const [open] = await tx.select().from(rollRequests).where(thisRoll(requestId)).for('update');
          if (!open || open.closedAt) continue;
          const { actorId, asked, request } = open;
          if (!asked) throw new Error('The roll request is not confirmed yet');
          const judged = judge({ actorId, asked, request });
          if (judged.verdict === 'accepted') {
            await tx.update(rollRequests).set({ result: rolls, closedAt: sql`now()`, answeredBy: actionId }).where(thisRoll(requestId));
            await keepUse(requestId, { actorId, asked });
            return { answered: true, held: false, refusals };
          }
          if (judged.verdict === 'refused') {
            refusals.push(judged.why);
            refusedBy ??= { requestId, actorId, asked };
            if (judged.because) await tx.update(rollRequests).set({ refused: judged.because }).where(thisRoll(requestId));
          }
        }
        if (!refusedBy) return { answered: false, held: false, refusals };
        await tx.insert(playerActions).values({ ...done, ...game, forCard: refusedBy.requestId }).onConflictDoNothing({ target: [playerActions.worldId, playerActions.userId, playerActions.actionId] });
        await keepUse(refusedBy.requestId, refusedBy);
        return { answered: false, held: true, refusals };
      }),

    /** What players used up on the sheet to roll for a request. */
    async spentFor(requestId: string): Promise<{ item: string; spellLevel: number | null }[]> {
      const rows = await db.select({ action: playerActions.action }).from(playerActions).where(mine(playerActions, eq(playerActions.forCard, requestId))).orderBy(asc(playerActions.seq));
      return rows.flatMap(({ action }) => (action.kind === 'use' && action.spent ? [{ item: action.item, spellLevel: action.spellLevel }] : []));
    },

    /** Where a posted request stands. The clock of the database only says how long ago, and not what came first. `because` is why a roll on the sheet did not count. */
    async rollStatus(requestId: string): Promise<{ result: RollData[] | null; closed: boolean; waitedMs: number; typedMs: number | null; because: RollLacks | null; misses: number }> {
      const since = (time: SQL) => sql<string | null>`extract(epoch from clock_timestamp() - ${time}) * 1000`;
      const [request] = await db
        .select({ actorId: rollRequests.actorId, result: rollRequests.result, closedAt: rollRequests.closedAt, asked: rollRequests.asked, refused: rollRequests.refused, postedAt: rollRequests.postedAt, postedAfter: rollRequests.postedAfter, waited: since(sql`${rollRequests.postedAt}`) })
        .from(rollRequests)
        .where(thisRoll(requestId));
      if (!request) throw new Error('There is no such roll request in this game');
      const { asked, postedAt, postedAfter } = request;
      const [typed] =
        asked?.length && postedAt
          ? await db
              .select({ ms: since(sql`min(${playerMessages.createdAt})`) })
              .from(playerMessages)
              .where(mine(playerMessages, isNull(playerMessages.turnId), inArray(playerMessages.authorId, asked), gt(playerMessages.seq, postedAfter ?? 0)))
          : [];
      // Using the sheet and not the card is as good a sign that they have missed it.
      const [rolled] =
        asked?.length && postedAt
          ? await db
              .select({ ms: since(sql`min(${playerActions.createdAt})`) })
              .from(playerActions)
              .where(mine(playerActions, significant, eq(playerActions.creatureId, request.actorId), inArray(playerActions.authorId, asked), afterCard(requestId)))
          : [];
      /** How many rolls on the sheet were held back from this card. */
      const [missed] = await db
        .select({ count: sql<string>`count(*)` })
        .from(playerActions)
        .where(mine(playerActions, eq(playerActions.forCard, requestId), sql`${playerActions.action} ->> 'kind' = 'roll'`));
      const instead = [typed?.ms, rolled?.ms].flatMap((ms) => (ms == null ? [] : [Number(ms)]));
      return {
        result: request.result,
        closed: request.closedAt !== null,
        waitedMs: Number(request.waited ?? 0),
        typedMs: instead.length ? Math.max(...instead) : null,
        because: request.refused,
        misses: Number(missed?.count ?? 0),
      };
    },

    /** Gives a request up, unless it was answered at the last moment: that answer is given then. */
    async closeRoll(requestId: string): Promise<RollData[] | null> {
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
    async notes(limit: number): Promise<Note[]> {
      const rows = await db.select({ turnId: gmNotes.turnId, text: gmNotes.text }).from(gmNotes).where(mine(gmNotes)).orderBy(desc(gmNotes.seq)).limit(limit);
      return rows.reverse();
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

    /** Those that were changed last, the latest at the end. */
    async places(limit: number): Promise<KnownPlace[]> {
      const rows = await db
        .select({ name: places.name, col: places.col, row: places.row, map: places.map, mapName: places.mapName, holds: places.holds })
        .from(places)
        .where(mine(places))
        .orderBy(desc(places.updatedAt), desc(places.seq))
        .limit(limit);
      return rows.reverse().map(({ name, col, row, map, mapName, holds }) => ({
        name, hex: col === null || row === null ? null : { col, row }, map: map === null ? null : { id: map, name: mapName ?? '' }, holds,
      }));
    },

    async campaign(): Promise<Campaign | null> {
      const [row] = await db.select({ agreement: campaigns.agreement, planRequestedAt: campaigns.planRequestedAt, goal: campaigns.goal, book: campaigns.book }).from(campaigns).where(mine(campaigns));
      return row ? { agreement: row.agreement, planRequested: row.planRequestedAt !== null, planned: row.goal !== null, book: row.book !== null } : null;
    },

    /** The names of the imported adventures. The one thing of them that a game without a campaign may see. */
    async bookNames(): Promise<string[]> {
      const rows = await db.select({ name: adventures.name }).from(adventures).orderBy(asc(adventures.seq));
      return rows.map(({ name }) => name);
    },

    /** The sections of the adventure that the campaign runs, the book first. None if it runs none. */
    bookSections: (): Promise<BookSection[]> =>
      db
        .select({
          file: adventureFiles.hash, role: adventureFiles.role, number: adventureSections.number, title: adventureSections.title, above: adventureSections.above,
          also: adventureSections.also, page: adventureSections.page, lastPage: adventureSections.lastPage, text: adventureSections.text,
        })
        .from(campaigns)
        .innerJoin(adventures, eq(adventures.key, campaigns.book))
        .innerJoin(adventureFiles, eq(adventureFiles.adventure, adventures.seq))
        .innerJoin(adventureSections, eq(adventureSections.file, adventureFiles.seq))
        .where(mine(campaigns))
        .orderBy(sql`${adventureFiles.role} <> 'book'`, asc(adventureFiles.path), asc(adventureSections.number)),

    /**
     * The maps of the adventure that the campaign runs, if players may be shown them. None if it runs none.
     * One is only given as prepared while the marks are those of then: else the copy that was drawn on may show one.
     */
    async bookMaps(): Promise<BookMap[]> {
      const prepared = sql<Prepared | null>`case when ${adventureMaps.preparedMarks} = ${marksNow} then ${adventureMaps.prepared} end`.mapWith(adventureMaps.prepared);
      return db
        .select({ hash: adventureMaps.hash, place: adventureMaps.place, description: adventureMaps.description, gridDrawn: adventureMaps.gridDrawn, shown: adventureMaps.shown, prepared })
        .from(campaigns)
        .innerJoin(adventures, eq(adventures.key, campaigns.book))
        .innerJoin(adventureMaps, eq(adventureMaps.adventure, adventures.seq))
        .where(mine(campaigns, eq(adventureMaps.used, true), eq(adventureMaps.isMap, true), eq(adventureMaps.clean, true), or(isNotNull(adventureMaps.shown), isNotNull(prepared))))
        .orderBy(asc(adventureMaps.seq));
    },

    /** What only the DM may know of the prepared maps of the adventure that the campaign runs, if they are offered (`bookMaps`). */
    async preparedMaps(): Promise<PreparedMap[]> {
      const { prepared } = adventureMaps;
      return db
        .select({ hash: adventureMaps.hash, also: sql<string[]>`${prepared}->'also'`, known: sql<Prepared['known']>`${prepared}->'known'` })
        .from(campaigns)
        .innerJoin(adventures, eq(adventures.key, campaigns.book))
        .innerJoin(adventureMaps, eq(adventureMaps.adventure, adventures.seq))
        .where(mine(campaigns, eq(adventureMaps.used, true), eq(adventureMaps.isMap, true), eq(adventureMaps.clean, true), isNotNull(prepared), eq(adventureMaps.preparedMarks, marksNow)))
        .orderBy(asc(adventureMaps.seq));
    },

    /** What has been saved of a plan that is not finished. */
    async planDraft(): Promise<Draft> {
      const [row] = await db.select({ draft: campaigns.draft }).from(campaigns).where(mine(campaigns));
      return row?.draft ?? emptyDraft();
    },

    savePlanDraft: (turnId: string, draft: Draft): Promise<void> =>
      db.transaction(async (tx) => {
        await actingTurn(tx, turnId);
        await tx.update(campaigns).set({ draft }).where(mine(campaigns, isNotNull(campaigns.planRequestedAt)));
      }),

    /** Saves a whole plan, or nothing of it. False, and nothing changes, if none is wanted. */
    finishPlan: (turnId: string, plan: Plan): Promise<boolean> =>
      db.transaction(async (tx) => {
        await actingTurn(tx, turnId);
        const { chapters: outlined, ...outline } = plan.outline;
        const wanted = await tx
          .update(campaigns)
          .set({ goal: plan.goal, outline, draft: null, planRequestedAt: null, openingDue: true })
          .where(mine(campaigns, isNotNull(campaigns.planRequestedAt)))
          .returning({ seq: campaigns.seq });
        if (!wanted.length) return false;
        await tx.insert(chapters).values(outlined.map((chapter, i) => ({ ...game, number: i + 1, ...chapter, detail: i === 0 ? plan.chapter : null })));
        if (plan.clues.length) await tx.insert(clues).values(plan.clues.map((clue) => ({ ...game, key: nameKey(clue.name), ...clue })));
        await saveEncounters(tx, 1, plan.encounters);
        for (const person of plan.people) await savePerson(tx, person);
        return true;
      }),

    /**
     * Saves the whole plan of the chapter now, with the later chapters if they were revised, or
     * nothing of it. False, and nothing changes, if none is wanted. The goal is not touched.
     */
    finishChapter: (turnId: string, plan: ChapterPlan): Promise<boolean> =>
      db.transaction(async (tx) => {
        await actingTurn(tx, turnId);
        const campaign = await heldCampaign(tx);
        const now = campaign?.goal && campaign.planRequestedAt ? await chapterNow(tx) : undefined;
        if (!now) return false;
        const { number } = now;
        if (plan.later) {
          await tx.delete(chapters).where(mine(chapters, gte(chapters.number, number)));
          await tx.insert(chapters).values(plan.later.map((chapter, i) => ({ ...game, number: number + i, ...chapter })));
        }
        await tx.update(chapters).set({ detail: plan.chapter }).where(mine(chapters, eq(chapters.number, number)));
        for (const clue of plan.clues) {
          await tx.insert(clues).values({ ...game, key: nameKey(clue.name), ...clue }).onConflictDoUpdate({ target: [clues.worldId, clues.userId, clues.key], set: clue, setWhere: eq(clues.found, false) });
        }
        await tx.delete(encounters).where(mine(encounters, eq(encounters.chapter, number)));
        await tx.delete(mapWishes).where(mine(mapWishes, eq(mapWishes.chapter, number), isNull(mapWishes.startedAt), isNull(mapWishes.file), eq(mapWishes.kept, false)));
        await saveEncounters(tx, number, plan.encounters);
        for (const person of plan.people) await savePerson(tx, person);
        await tx.update(campaigns).set({ draft: null, planRequestedAt: null }).where(mine(campaigns));
        return true;
      }),

    /** Gives the plan up, so that it is not tried for ever, and stores what the players are told. What was drafted is kept. */
    failPlan: (turnId: string, narration: string): Promise<string> =>
      db.transaction(async (tx) => {
        const [turn] = await tx.select({ narration: turns.narration }).from(turns).where(thisTurn(turnId)).for('update');
        // Repeated, when the answer to the first time was lost.
        const told = found(turn).narration;
        if (told !== null) return told;
        await tx.update(campaigns).set({ planRequestedAt: null }).where(mine(campaigns));
        await tx.update(turns).set({ narration, gaveUp: true }).where(thisTurn(turnId));
        return narration;
      }),

    /** The plan of the campaign, if there is one. */
    async plan(): Promise<SavedPlan | null> {
      const [campaign] = await db.select({ goal: campaigns.goal, outline: campaigns.outline }).from(campaigns).where(mine(campaigns));
      if (!campaign?.goal || !campaign.outline) return null;
      // A painted map is that of the encounter that wished for it.
      const painted = await db
        .select({ chapter: mapWishes.chapter, key: mapWishes.key, name: mapWishes.name })
        .from(mapWishes)
        .where(mine(mapWishes, isNotNull(mapWishes.file)));
      const paintedFor = (chapter: number, encounter: string) => {
        const wish = painted.find((each) => each.chapter === chapter && each.key === nameKey(encounter));
        return wish && paintedId(wish.name);
      };
      return {
        goal: campaign.goal,
        outline: campaign.outline,
        chapters: await db
          .select({ number: chapters.number, title: chapters.title, purpose: chapters.purpose, place: chapters.place, leadsToGoal: chapters.leadsToGoal, detail: chapters.detail, ending: chapters.ending })
          .from(chapters)
          .where(mine(chapters))
          .orderBy(asc(chapters.number)),
        clues: await db
          .select({ name: clues.name, chapter: clues.chapter, toGoal: clues.toGoal, conclusion: clues.conclusion, place: clues.place, clue: clues.clue, found: clues.found })
          .from(clues)
          .where(mine(clues))
          .orderBy(asc(clues.seq)),
        encounters: (await db
          .select({
            chapter: encounters.chapter, name: encounters.name, monsters: encounters.monsters, ground: encounters.ground, want: encounters.want,
            giveUp: encounters.giveUp, map: encounters.map, mapId: encounters.mapId, rating: encounters.rating, adjustedXp: encounters.adjustedXp,
          })
          .from(encounters)
          .where(mine(encounters))
          .orderBy(asc(encounters.seq)))
          .map(({ mapId, ...encounter }) => {
            const map = mapId ?? paintedFor(encounter.chapter, encounter.name);
            return { ...encounter, ...(map !== undefined && { mapId: map }) };
          }),
      };
    },

    /** The drawn maps of this game, in the order they were made. */
    drawnMaps: (): Promise<DrawnMap[]> =>
      db.select({ name: drawnMaps.name, spec: drawnMaps.spec, seed: drawnMaps.seed, layout: drawnMaps.layout }).from(drawnMaps).where(mine(drawnMaps)).orderBy(asc(drawnMaps.seq)),

    /** The name of the copy of a map, made up the first time and the same ever after. What is known of one of the book is kept with it. */
    async mapFile(hash: string, kind: string, book?: OfBook): Promise<string> {
      const about = book && { bookMap: book.map, known: book.known };
      const target = [mapFiles.worldId, mapFiles.userId, mapFiles.hash];
      const added = db.insert(mapFiles).values({ ...game, hash, file: `${randomBytes(16).toString('hex')}.${kind}`, ...about });
      await (about ? added.onConflictDoUpdate({ target, set: about }) : added.onConflictDoNothing({ target }));
      const [row] = await db.select({ file: mapFiles.file }).from(mapFiles).where(mine(mapFiles, eq(mapFiles.hash, hash)));
      if (!row) throw new Error('The name of a map was not kept');
      return row.file;
    },

    /**
     * What only the DM may know of the scene with that file, if it is of a map of the adventure that the campaign runs.
     * If the user has since put right what is known of that same scene, such as a label, it is that.
     */
    async mapKnown(file: string): Promise<KnownOfMap | undefined> {
      const [row] = await db
        .select({ known: mapFiles.known, hash: adventureMaps.hash, prepared: adventureMaps.prepared })
        .from(campaigns)
        .innerJoin(adventures, eq(adventures.key, campaigns.book))
        .innerJoin(adventureMaps, eq(adventureMaps.adventure, adventures.seq))
        .innerJoin(mapFiles, and(eq(mapFiles.bookMap, adventureMaps.hash), mine(mapFiles)))
        .where(mine(campaigns, eq(mapFiles.file, file)));
      const now = row?.known?.prepared && row.prepared && knownOf(row.prepared);
      const known = (now && now.prepared?.of === row.known?.prepared?.of ? now : row?.known) ?? undefined;
      return known?.prepared ? { ...known, prepared: { ...known.prepared, hash: row!.hash } } : known;
    },

    /**
     * The maps to be painted or painted already, in the order they were wished for. One of a chapter
     * that has ended is left out, unless it was begun, as it may have been paid for, or released.
     */
    async mapWishes(): Promise<MapWish[]> {
      const open = await toPaint();
      const rows = await db
        .select({ name: mapWishes.name, picture: mapWishes.picture, shape: mapWishes.shape, startedAt: mapWishes.startedAt, generationId: mapWishes.generationId, file: mapWishes.file, columns: mapWishes.columns, rows: mapWishes.rows })
        .from(mapWishes)
        .where(mine(mapWishes, or(isNotNull(mapWishes.file), isNotNull(mapWishes.startedAt), eq(mapWishes.kept, true), open)))
        .orderBy(asc(mapWishes.seq));
      return rows.map(({ startedAt, file, columns, rows: high, ...wish }) => ({
        ...wish,
        started: startedAt !== null,
        painted: file !== null && columns !== null && high !== null ? { file, columns, rows: high } : null,
      }));
    },

    /** How many maps of the chapter now are still to be painted, for the players to be told that some can be. */
    async wishedMaps(): Promise<number> {
      const open = await toPaint();
      return (await db.select({ seq: mapWishes.seq }).from(mapWishes).where(mine(mapWishes, open))).length;
    },

    /** Notes that a painter is about to be asked. Only the first to do so gets `go`. */
    async startPainting(name: string): Promise<PaintStart> {
      const first = await db
        .update(mapWishes)
        .set({ startedAt: sql`now()` })
        .where(and(thisWish(name), isNull(mapWishes.startedAt), isNull(mapWishes.file)))
        .returning({ seq: mapWishes.seq });
      if (first.length) return 'go';
      const [wish] = await db.select({ file: mapWishes.file, generationId: mapWishes.generationId }).from(mapWishes).where(thisWish(name));
      if (!wish) return 'unknown';
      return wish.file !== null ? 'painted' : wish.generationId !== null ? 'recorded' : 'started';
    },

    /** Keeps the painter's id of what was asked for. False if that cannot be: not started, painted, or another is kept. */
    async recordGeneration(name: string, generationId: string): Promise<boolean> {
      const kept = await db
        .update(mapWishes)
        .set({ generationId })
        .where(and(thisWish(name), isNotNull(mapWishes.startedAt), isNull(mapWishes.file), or(isNull(mapWishes.generationId), eq(mapWishes.generationId, generationId))))
        .returning({ seq: mapWishes.seq });
      return kept.length > 0;
    },

    /** Keeps the painted picture, once, or in place of one whose file is gone if `replace` says so. */
    async finishPainting(name: string, picture: PaintedPicture, { replace = false } = {}): Promise<boolean> {
      const kept = await db
        .update(mapWishes)
        .set(picture)
        .where(and(thisWish(name), replace ? undefined : isNull(mapWishes.file)))
        .returning({ seq: mapWishes.seq });
      return kept.length > 0;
    },

    /**
     * Forgets that a painting was begun, so that it may be asked for, and paid for, again. A recorded
     * generation was paid for, and is given up only with `dropGeneration`. A painted one is left alone
     * unless its file is `gone`.
     */
    async releasePainting(name: string, { dropGeneration = false, gone = false } = {}): Promise<boolean> {
      const released = await db
        .update(mapWishes)
        .set({ startedAt: null, generationId: null, file: null, columns: null, rows: null, kept: true })
        .where(and(thisWish(name), gone ? undefined : isNull(mapWishes.file), dropGeneration ? undefined : isNull(mapWishes.generationId)))
        .returning({ seq: mapWishes.seq });
      return released.length > 0;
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

    async recordUsage(turnId: string, purpose: 'play' | 'recap' | 'summary' | 'plan', provider: string, usage: TokenCounts): Promise<void> {
      await db.insert(tokenUsage).values({ ...game, turnId, purpose, provider, ...usage });
    },
  };
}

export type GameStore = ReturnType<typeof gameStore>;
