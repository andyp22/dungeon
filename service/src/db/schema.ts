import type { Dungeon, Layout } from '@dungeon/mapgen';
/**
 * Every row of a game belongs to it: a Foundry world, and the DM user the module signed in as. A row
 * that belongs to a turn has a foreign key on all three, so the database refuses one of another game.
 * The imported adventures, at the end, belong to no game: they are the library of this PC.
 * After a change, run `npm run db:generate` and commit the migration.
 */
import type { PlayerAction, RollData, RollLacks } from '@dungeon/shared';
import { sql } from 'drizzle-orm';
import type { FloorPlan } from '../adventure/floor-plan';
import type { AdventureFile } from '../adventure/folder';
import type { HandMarks, Marks, Part } from '../adventure/paint-out';
import type { Shown } from '../adventure/versions';
import type { Agreement } from '../dm/campaign';
import type { ChapterDetail, Draft, Goal, Monster, Outline, PaintShape } from '../dm/plan';
import type { AskedRoll } from '../dm/rolls';
import type { KnownOfMap } from '../maps/book-walls';
import type { Prepared } from '../prepare/prepared';
import { bigint, boolean, doublePrecision, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export type TurnKind = 'play' | 'recap' | 'plan';
type AdventureRole = AdventureFile['role'];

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
  /** `play`, `recap` (a player asked what has happened), or `plan`: the campaign is planned, in secret. */
  kind: text('kind').$type<TurnKind>().notNull().default('play'),
  attempts: integer('attempts').notNull().default(0),
  /** What the DM says. Never replaced once written. */
  narration: text('narration'),
  /** The narration only says that there is no answer. */
  gaveUp: boolean('gave_up').notNull().default(false),
  /** Whose turn of a fight it was when this began, as `fightKey` writes it. Null outside a fight. */
  fight: text('fight'),
  /** The DM goes on with a fight by itself: no player has written. */
  continues: boolean('continues').notNull().default(false),
  /** The DM waits for a player to decide something before the fight goes on. */
  paused: boolean('paused').notNull().default(false),
  /** The DM is to open the first scene of the campaign with it. */
  opening: boolean('opening').notNull().default(false),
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
  /** Asks for a recap, which is given in a turn of its own. */
  recap: boolean('recap').notNull().default(false),
  /** The turn that answers it. Null while it waits. */
  turnId: uuid('turn_id'),
  createdAt: createdAt(),
}, (t) => [
  unique('player_messages_once').on(t.worldId, t.userId, t.messageId),
  index('player_messages_turn').on(t.worldId, t.userId, t.turnId),
  ofTurn('player_messages_turn_game', t),
]);

/** What people did in Foundry on their own: items, rolls, moves and hit points. The turn that is told of it answers it. */
export const playerActions = pgTable('player_actions', {
  seq: seq(),
  ...game(),
  /** Foundry's id of the chat message, or one the module made up. */
  actionId: text('action_id').notNull(),
  authorId: text('author_id').notNull(),
  authorName: text('author_name').notNull(),
  fromGm: boolean('from_gm').notNull(),
  creatureId: text('creature_id').notNull(),
  creatureName: text('creature_name').notNull(),
  /** The other players have not seen it. */
  private: boolean('private').notNull(),
  action: jsonb('action').$type<PlayerAction>().notNull(),
  /** Whose turn of a fight it was then. */
  fight: text('fight'),
  /** Null while no turn has been told of it. */
  turnId: uuid('turn_id'),
  /** The roll request that it answered, or failed to. Then it is nothing the player did on their own, and no turn is told of it as such. */
  forCard: text('for_card'),
  createdAt: createdAt(),
}, (t) => [
  unique('player_actions_once').on(t.worldId, t.userId, t.actionId),
  index('player_actions_turn').on(t.worldId, t.userId, t.turnId),
  ofTurn('player_actions_turn_game', t),
]);

/**
 * What the model's tool calls did, so that a retried turn does nothing twice. One that changes
 * something in Foundry is written down before it starts, and `seq` is part of the command's id.
 */
export const toolCalls = pgTable('tool_calls', {
  seq: seq(),
  ...game(),
  turnId: uuid('turn_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  input: jsonb('input').$type<unknown>().notNull(),
  /** Wrapped as `{ value }`, since a bare null would be SQL's. Null while it is under way. */
  result: jsonb('result').$type<{ value: unknown }>(),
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

/** Rolls the DM asked players for. The difficulty stays with the tool call. */
export const rollRequests = pgTable('roll_requests', {
  seq: seq(),
  ...game(),
  turnId: uuid('turn_id').notNull(),
  requestId: text('request_id').notNull(),
  actorId: text('actor_id').notNull(),
  /** What to roll, as it was put to the player. */
  request: jsonb('request').$type<AskedRoll>().notNull(),
  /** The users who may answer. Null until Foundry has said so. */
  asked: jsonb('asked').$type<string[]>(),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  /** The last message there was then. What came later has a higher one, which the clock cannot promise. */
  postedAfter: bigint('posted_after', { mode: 'number' }),
  /** The rolls that were accepted. Damage of several types is several rolls. */
  result: jsonb('result').$type<RollData[]>(),
  /** The chat message of the roll on the sheet that was the answer. */
  answeredBy: text('answered_by'),
  /** What the last roll on the sheet that did not count was wrong in. */
  refused: text('refused').$type<RollLacks>(),
  /** When it was answered or given up. */
  closedAt: timestamp('closed_at', { withTimezone: true }),
}, (t) => [unique('roll_requests_once').on(t.worldId, t.userId, t.requestId), ofTurn('roll_requests_turn_game', t)]);

/** What happened by the rules: rolls, damage, healing, conditions and rewards. */
export const events = pgTable('events', {
  seq: seq(),
  ...game(),
  turnId: uuid('turn_id').notNull(),
  kind: text('kind').notNull(),
  /** What those who saw the turn may know. */
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  /** What only the DM knows of it, such as the difficulty. */
  secret: jsonb('secret').$type<Record<string, unknown>>(),
  /** Nobody but the DM knows that it happened. */
  hidden: boolean('hidden').notNull(),
  createdAt: createdAt(),
}, (t) => [index('events_turn').on(t.worldId, t.userId, t.turnId), ofTurn('events_turn_game', t)]);

/** What the DM keeps about the people of the world. Never sent to Foundry. */
export const npcs = pgTable('npcs', {
  seq: seq(),
  ...game(),
  /** The name in lower case, by which it is known. */
  key: text('key').notNull(),
  name: text('name').notNull(),
  notes: text('notes'),
  agenda: text('agenda'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique('npcs_once').on(t.worldId, t.userId, t.key)]);

/** What the DM has found or made up of the places of the world. Never sent to Foundry. */
export const places = pgTable('places', {
  seq: seq(),
  ...game(),
  /** The hex and its map, or the name in lower case, by which it is known. */
  key: text('key').notNull(),
  name: text('name'),
  col: integer('col'),
  row: integer('row'),
  /** The scene a hex is counted on, and its name. */
  map: text('map'),
  mapName: text('map_name'),
  holds: text('holds').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique('places_once').on(t.worldId, t.userId, t.key)]);

/** The campaign of a game, of which there is one at most. */
export const campaigns = pgTable('campaigns', {
  seq: seq(),
  ...game(),
  /** What session zero came to. */
  agreement: jsonb('agreement').$type<Agreement>().notNull(),
  /** Since when a plan is wanted. Null once none is. */
  planRequestedAt: timestamp('plan_requested_at', { withTimezone: true }),
  /** The goal of the plan. Null while there is no plan. It never changes. */
  goal: jsonb('goal').$type<Goal>(),
  /** What is really going on. Its chapters are in `chapters`. */
  outline: jsonb('outline').$type<Omit<Outline, 'chapters'>>(),
  /** What a planning turn has saved of a plan that is not finished. */
  draft: jsonb('draft').$type<Draft>(),
  /** The campaign is planned, and no turn has opened its first scene yet. */
  openingDue: boolean('opening_due').notNull().default(false),
  /** The `key` of the imported adventure that the campaign runs, if it runs one. All a game reaches of those tables goes by this. */
  book: text('book'),
  createdAt: createdAt(),
}, (t) => [unique('campaigns_once').on(t.worldId, t.userId)]);

const ofCampaign = (name: string, t: { worldId: Column; userId: Column }) =>
  foreignKey({ name, columns: [t.worldId, t.userId], foreignColumns: [campaigns.worldId, campaigns.userId] }).onDelete('cascade');

/** The chapters of a plan. The plan tables are secret: nothing of them ever reaches Foundry. */
export const chapters = pgTable('chapters', {
  seq: seq(),
  ...game(),
  number: integer('number').notNull(),
  title: text('title').notNull(),
  purpose: text('purpose').notNull(),
  place: text('place').notNull(),
  leadsToGoal: text('leads_to_goal').notNull(),
  /** Null until the chapter is planned. */
  detail: jsonb('detail').$type<ChapterDetail>(),
  /** What happened in it, as the DM told when it ended. Null until then: the first of those is the chapter now. */
  ending: text('ending'),
}, (t) => [unique('chapters_once').on(t.worldId, t.userId, t.number), ofCampaign('chapters_campaign', t)]);

export const clues = pgTable('clues', {
  seq: seq(),
  ...game(),
  chapter: integer('chapter').notNull(),
  /** The name in lower case, by which it is known. */
  key: text('key').notNull(),
  name: text('name').notNull(),
  toGoal: boolean('to_goal').notNull(),
  conclusion: text('conclusion').notNull(),
  place: text('place').notNull(),
  clue: text('clue').notNull(),
  found: boolean('found').notNull().default(false),
}, (t) => [unique('clues_once').on(t.worldId, t.userId, t.key), ofCampaign('clues_campaign', t)]);

export const encounters = pgTable('encounters', {
  seq: seq(),
  ...game(),
  chapter: integer('chapter').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  monsters: jsonb('monsters').$type<Monster[]>().notNull(),
  ground: text('ground').notNull(),
  want: text('want').notNull(),
  giveUp: text('give_up').notNull(),
  /** What a map for it has to show. */
  map: text('map').notNull(),
  /** The map of the library that the planner chose for it, if any. */
  mapId: text('map_id'),
  rating: text('rating').notNull(),
  /** Not whole when one monster counts one and a half times. */
  adjustedXp: doublePrecision('adjusted_xp').notNull(),
}, (t) => [unique('encounters_once').on(t.worldId, t.userId, t.chapter, t.key), ofCampaign('encounters_campaign', t)]);

/**
 * The random name under which the picture of a map was copied into Foundry's data folder. It is
 * kept so that the map has one copy, and so one scene, however often it is shown.
 */
export const mapFiles = pgTable('map_files', {
  seq: seq(),
  ...game(),
  /** Of what the scene is made of, the picture included. */
  hash: text('hash').notNull(),
  file: text('file').notNull(),
  /** The `hash` of the map of the campaign's adventure that it is a copy of. */
  bookMap: text('book_map'),
  /** What only the DM may know of that scene, such as its secret doors. It never goes to Foundry. */
  known: jsonb('known').$type<KnownOfMap>(),
}, (t) => [unique('map_files_once').on(t.worldId, t.userId, t.hash)]);

/**
 * A map that a plan wants painted, and how far the painting has come. What it shows is secret like
 * the plan. It is kept apart from the encounters, which a chapter can replace: what was paid for stays.
 */
export const mapWishes = pgTable('map_wishes', {
  seq: seq(),
  ...game(),
  /** Random, so that it says nothing: the picture is committed under it. */
  name: text('name').notNull(),
  /** The encounter that wished for it. */
  chapter: integer('chapter').notNull(),
  key: text('key').notNull(),
  picture: text('picture').notNull(),
  shape: text('shape').$type<PaintShape>().notNull(),
  /** Set before a painter is asked, so that nothing is paid for twice. */
  startedAt: timestamp('started_at', { withTimezone: true }),
  /** The painter's id of the generation, written down before anything is waited for. */
  generationId: text('generation_id'),
  /** Released to be painted again: it stays wanted, though its chapter may have ended. */
  kept: boolean('kept').notNull().default(false),
  /** The painted picture, with its size in squares. Null until it is saved. */
  file: text('file'),
  columns: integer('columns'),
  rows: integer('rows'),
  createdAt: createdAt(),
}, (t) => [
  unique('map_wishes_once').on(t.worldId, t.userId, t.chapter, t.key),
  unique('map_wishes_name').on(t.worldId, t.userId, t.name),
  ofCampaign('map_wishes_campaign', t),
]);

/**
 * A dungeon the DM described, and what was made of it. It is secret until it is shown. The layout is
 * kept, and not only what it was made from, so that a later generator does not change a map.
 */
export const drawnMaps = pgTable('drawn_maps', {
  seq: seq(),
  ...game(),
  /** Random: the picture is put into Foundry under it. */
  name: text('name').notNull(),
  spec: jsonb('spec').$type<Dungeon>().notNull(),
  seed: text('seed').notNull(),
  layout: jsonb('layout').$type<Layout>().notNull(),
  generator: integer('generator').notNull(),
  createdAt: createdAt(),
}, (t) => [unique('drawn_maps_name').on(t.worldId, t.userId, t.name)]);

/**
 * The story of the older turns. What everyone saw and what one player saw in private are kept
 * apart, so that the one never needs to be picked out of the other. Every version is kept.
 */
export const summaries = pgTable('summaries', {
  seq: seq(),
  ...game(),
  /** The Foundry user who shares it with the DM. Null for what everyone knows. */
  audience: text('audience'),
  audienceName: text('audience_name'),
  text: text('text').notNull(),
  /** The last turn it covers, by `turns.seq`. */
  upTo: bigint('up_to', { mode: 'number' }).notNull(),
  createdAt: createdAt(),
}, (t) => [unique('summaries_once').on(t.worldId, t.userId, t.audience, t.upTo).nullsNotDistinct()]);

export const tokenUsage = pgTable('token_usage', {
  seq: seq(),
  ...game(),
  turnId: uuid('turn_id').notNull(),
  /** `play`, `recap`, `summary` or `plan`. */
  purpose: text('purpose').notNull().default('play'),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  inputTokens: integer('input_tokens').notNull(),
  outputTokens: integer('output_tokens').notNull(),
  cacheReadTokens: integer('cache_read_tokens').notNull(),
  cacheWriteTokens: integer('cache_write_tokens').notNull(),
  createdAt: createdAt(),
}, (t) => [index('token_usage_game').on(t.worldId, t.userId, t.seq), ofTurn('token_usage_turn_game', t)]);

/**
 * The adventures imported from PDFs, with `npm run adventure:import`. That is run on the PC, with no
 * world, and every game of this PC can be offered them, so these tables are scoped by adventure and not
 * by game. They hold only what was in the files. Whatever a game makes of them belongs in its own tables.
 * All of it is the DM's secret.
 */
export const adventures = pgTable('adventures', {
  seq: seq(),
  /** The name in lower case, by which it is known. */
  key: text('key').notNull(),
  name: text('name').notNull(),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique('adventures_once').on(t.key)]);

/**
 * A PDF with text. The row stays when the adventure is imported again and the file has not changed,
 * so that what hangs on it, such as what a model read from the file, stays too.
 */
export const adventureFiles = pgTable('adventure_files', {
  seq: seq(),
  adventure: bigint('adventure', { mode: 'number' }).notNull().references(() => adventures.seq, { onDelete: 'cascade' }),
  /** SHA-256 of the file. */
  hash: text('hash').notNull(),
  /** From the imported folder. */
  path: text('path').notNull(),
  pages: integer('pages').notNull(),
  role: text('role').$type<AdventureRole>().notNull(),
}, (t) => [unique('adventure_files_once').on(t.adventure, t.hash)]);

/** The parts of a file that the DM reads one at a time. */
export const adventureSections = pgTable('adventure_sections', {
  seq: seq(),
  file: bigint('file', { mode: 'number' }).notNull().references(() => adventureFiles.seq, { onDelete: 'cascade' }),
  /** Its place in the file, counted from 1. */
  number: integer('number').notNull(),
  title: text('title').notNull(),
  above: jsonb('above').$type<string[]>().notNull(),
  /** Other titles that lead here. */
  also: jsonb('also').$type<string[]>().notNull(),
  page: integer('page').notNull(),
  lastPage: integer('last_page').notNull(),
  text: text('text').notNull(),
}, (t) => [unique('adventure_sections_once').on(t.file, t.number)]);

/**
 * The pictures that came with an adventure, as files or in its PDFs, with what a model said of each and what
 * code measured, from `npm run adventure:maps`. Also those that are no maps or are in the folder no
 * more: each answer was paid for, and is never asked for again.
 */
export const adventureMaps = pgTable('adventure_maps', {
  seq: seq(),
  adventure: bigint('adventure', { mode: 'number' }).notNull().references(() => adventures.seq, { onDelete: 'cascade' }),
  /** SHA-256 of the file, or of the pixels of a picture in a PDF. */
  hash: text('hash').notNull(),
  inPdf: boolean('in_pdf').notNull().default(false),
  /** It is in the folder. */
  used: boolean('used').notNull().default(true),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  /** Pixels a square, and where the first lines are. Null if no grid could be measured. */
  grid: doublePrecision('grid'),
  gridX: doublePrecision('grid_x'),
  gridY: doublePrecision('grid_y'),
  /** The picture in grey and very small, in base64, to know versions of one map by. */
  print: text('print').notNull(),
  isMap: boolean('is_map').notNull(),
  /** The first look found nothing on it that players must not see. It is shown only once it is `clean` too. */
  forPlayers: boolean('for_players').notNull(),
  gridDrawn: boolean('grid_drawn').notNull(),
  /** The side of a square in the world of the game. Null if there is no telling. */
  feet: doublePrecision('feet'),
  place: text('place').notNull(),
  description: text('description').notNull(),
  /** The part of the picture that is the map, if that is not all of it. */
  area: jsonb('area').$type<Part>(),
  /** What each look found that players must not see. */
  marks: jsonb('marks').$type<Marks[]>().notNull().default([]),
  /** What a person gave to be painted out as well, before those. Kept, as a check may have passed only thanks to it. */
  byHand: jsonb('by_hand').$type<HandMarks>(),
  /** All of that was painted out, and a check of the whole and its quarters found nothing more: players may see it. */
  clean: boolean('clean').notNull().default(false),
  /** The copy that players may be shown. Nothing else of this table ever leaves the service, but for the scene and the picture of `prepared`. */
  shown: jsonb('shown').$type<Shown>(),
  /** Where its rooms and doors are, as a model read them once. With one version of each map that was asked about. */
  floorPlan: jsonb('floor_plan').$type<FloorPlan>(),
  /** The hash of the version whose `floor_plan` serves this one as well, so that it is not asked about again. */
  planOf: text('plan_of'),
  /** The walls, rooms and lights that the user drew for it. Only `npm run maps:collect` writes it. */
  prepared: jsonb('prepared').$type<Prepared>(),
  /** Of the marks that were known then. If others are known now, the copy that was drawn on may still show one, and is not offered. */
  preparedMarks: text('prepared_marks'),
}, (t) => [unique('adventure_maps_once').on(t.adventure, t.hash)]);

/** Says which marks for the DM are known of a map, as Postgres has it. */
export const marksNow = sql<string>`md5(jsonb_build_array(${adventureMaps.marks}, ${adventureMaps.byHand})::text)`;
