/**
 * Every row belongs to a game: a Foundry world, and the DM user the module signed in as. A row that
 * belongs to a turn has a foreign key on all three, so the database refuses one of another game.
 * After a change, run `npm run db:generate` and commit the migration.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const game = () => ({ worldId: text('world_id').notNull(), userId: text('user_id').notNull() });
/** Gives rows their order. */
const seq = () => bigint('seq', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const turns = pgTable('turns', {
  id: uuid('id').notNull().unique().defaultRandom(),
  seq: seq(),
  ...game(),
  /** The Foundry user whose private note this turn answers. Null for a public one. */
  privateTo: text('private_to'),
  attempts: integer('attempts').notNull().default(0),
  /** What the DM says. Never replaced once written. */
  narration: text('narration'),
  /** The narration only says that there is no answer. */
  gaveUp: boolean('gave_up').notNull().default(false),
  createdAt: createdAt(),
  /** When the narration was posted. */
  finishedAt: timestamp('finished_at', { withTimezone: true }),
}, (t) => [
  unique('turns_game').on(t.id, t.worldId, t.userId),
  uniqueIndex('turns_one_under_way').on(t.worldId, t.userId).where(sql`${t.finishedAt} is null`),
  index('turns_history').on(t.worldId, t.userId, t.seq),
]);

type Column = Parameters<typeof foreignKey>[0]['columns'][number];
const ofTurn = (name: string, t: { turnId: Column; worldId: Column; userId: Column }) =>
  foreignKey({ name, columns: [t.turnId, t.worldId, t.userId], foreignColumns: [turns.id, turns.worldId, turns.userId] }).onDelete('cascade');

export const playerMessages = pgTable('player_messages', {
  seq: seq(),
  ...game(),
  /** Foundry's id of the chat message. */
  messageId: text('message_id').notNull(),
  /** The Foundry user who wrote it. */
  authorId: text('author_id').notNull(),
  authorName: text('author_name').notNull(),
  /** The name they spoke under, if it was as an actor they own. */
  character: text('character'),
  fromGm: boolean('from_gm').notNull(),
  /** Whispered to the DM. */
  private: boolean('private').notNull(),
  /** Plain text. */
  text: text('text').notNull(),
  /** The turn that answers it. Null while it waits. */
  turnId: uuid('turn_id'),
  createdAt: createdAt(),
}, (t) => [
  unique('player_messages_once').on(t.worldId, t.userId, t.messageId),
  index('player_messages_turn').on(t.worldId, t.userId, t.turnId),
  ofTurn('player_messages_turn_game', t),
]);

/** What the model's tool calls did, so that a retried turn does nothing twice. */
export const toolCalls = pgTable('tool_calls', {
  seq: seq(),
  ...game(),
  turnId: uuid('turn_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  input: jsonb('input').$type<unknown>().notNull(),
  /** Wrapped as `{ value }`, since a bare null would be SQL's. */
  result: jsonb('result').$type<{ value: unknown }>().notNull(),
  createdAt: createdAt(),
}, (t) => [unique('tool_calls_once').on(t.turnId, t.key), ofTurn('tool_calls_turn_game', t)]);

/** The DM's own notes. Never sent to Foundry. */
export const gmNotes = pgTable('gm_notes', {
  seq: seq(),
  ...game(),
  turnId: uuid('turn_id').notNull(),
  text: text('text').notNull(),
  createdAt: createdAt(),
}, (t) => [index('gm_notes_game').on(t.worldId, t.userId, t.seq), ofTurn('gm_notes_turn_game', t)]);

export const tokenUsage = pgTable('token_usage', {
  seq: seq(),
  ...game(),
  turnId: uuid('turn_id').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull(),
  outputTokens: integer('output_tokens').notNull(),
  cacheReadTokens: integer('cache_read_tokens').notNull(),
  cacheWriteTokens: integer('cache_write_tokens').notNull(),
  createdAt: createdAt(),
}, (t) => [index('token_usage_game').on(t.worldId, t.userId, t.seq), ofTurn('token_usage_turn_game', t)]);
