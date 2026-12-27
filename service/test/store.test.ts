import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../src/db/migrate';
import { MESSAGES_PER_TURN, type NewMessage, gameStore } from '../src/db/store';
import { openEmptyTestDatabase } from './database';

const GAME = { worldId: 'my-world', userId: 'dmUser0000000001' };
const OTHERS = [
  ['another world', { ...GAME, worldId: 'other-world' }],
  ['another user', { ...GAME, userId: 'dmUser0000000002' }],
] as const;
const ANN = 'player0000000001';
const BOB = 'player0000000002';

let count = 0;
const said = (text: string, changes: Partial<NewMessage> = {}): NewMessage => ({
  messageId: `m${String(++count).padStart(15, '0')}`,
  authorId: ANN,
  authorName: 'Ann',
  character: 'Tordek',
  fromGm: false,
  private: false,
  text,
  ...changes,
});
const texts = (turn: { messages: { text: string }[] } | null) => turn?.messages.map(({ text }) => text);

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let store: ReturnType<typeof gameStore>;
beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());
beforeEach(async () => {
  await connection.db.execute(sql`truncate turns, player_messages, tool_calls, gm_notes, token_usage`);
  store = gameStore(connection.db, GAME);
});

/** Opens the next turn, which must exist. */
async function open(of = store) {
  const turn = await of.openTurn();
  if (!turn) throw new Error('no turn');
  return turn;
}
/** Plays a whole turn. */
async function play(text: string, narration: string, changes?: Partial<NewMessage>) {
  await store.addMessage(said(text, changes));
  const { id } = await open();
  await store.saveNarration(id, narration);
  await store.finishTurn(id);
  return id;
}
const rows = async (table: string) =>
  Number((await connection.db.execute(sql`select count(*) as n from ${sql.identifier(table)}`))[0]?.n);

describe('player messages', () => {
  it('are kept once, however often they arrive', async () => {
    const message = said('I open the door');
    await store.addMessage(message);
    await store.addMessage(message);
    expect(await rows('player_messages')).toBe(1);
    expect((await open()).messages).toEqual([message]);
    await store.addMessage(message);
    expect(await rows('player_messages')).toBe(1);
  });

  it.each(OTHERS)('with the same id belong to each game apart: %s', async (_case, other) => {
    const message = said('Hello');
    await store.addMessage(message);
    await gameStore(connection.db, other).addMessage(message);
    expect(await rows('player_messages')).toBe(2);
  });
});

describe('opening a turn', () => {
  it('gives nothing when nobody said anything', async () => {
    expect(await store.openTurn()).toBeNull();
  });

  it('takes all waiting public messages, in order', async () => {
    await store.addMessage(said('one'));
    await store.addMessage(said('two', { authorId: BOB }));
    const turn = await open();
    expect(turn).toMatchObject({ privateTo: null, attempts: 0, narration: null, gaveUp: false });
    expect(texts(turn)).toEqual(['one', 'two']);
  });

  it('resumes the turn under way, without what came in later', async () => {
    await store.addMessage(said('one'));
    const first = await open();
    await store.addMessage(said('two'));
    expect(await open(gameStore(connection.db, GAME))).toEqual(first);
    await store.saveNarration(first.id, 'x');
    await store.finishTurn(first.id);
    expect(texts(await open())).toEqual(['two']);
  });

  it('never mixes public messages, private ones, or private ones of different players', async () => {
    await store.addMessage(said('public 1'));
    await store.addMessage(said('ann 1', { private: true }));
    await store.addMessage(said('bob 1', { private: true, authorId: BOB }));
    await store.addMessage(said('public 2'));
    await store.addMessage(said('ann 2', { private: true }));
    const seen = [];
    for (let turn = await store.openTurn(); turn; turn = await store.openTurn()) {
      seen.push([turn.privateTo, texts(turn)]);
      await store.saveNarration(turn.id, 'x');
      await store.finishTurn(turn.id);
    }
    expect(seen).toEqual([
      [null, ['public 1', 'public 2']],
      [ANN, ['ann 1', 'ann 2']],
      [BOB, ['bob 1']],
    ]);
  });

  it('leaves what is too much for one turn to the next', async () => {
    for (let i = 0; i <= MESSAGES_PER_TURN; i++) await store.addMessage(said(`${i}`));
    expect((await open()).messages).toHaveLength(MESSAGES_PER_TURN);
  });

  it.each(OTHERS)("does not see the messages or the turn of %s", async (_case, other) => {
    const theirs = gameStore(connection.db, other);
    await store.addMessage(said('mine'));
    expect(await theirs.openTurn()).toBeNull();
    await open();
    expect(await theirs.openTurn()).toBeNull();
    await theirs.addMessage(said('theirs'));
    expect(texts(await open(theirs))).toEqual(['theirs']);
    expect(texts(await open())).toEqual(['mine']);
  });
});

describe('a turn', () => {
  it('counts its attempts, and one that was called off does not count', async () => {
    await store.addMessage(said('one'));
    const { id } = await open();
    expect(await store.startAttempt(id)).toBe(1);
    expect(await store.startAttempt(id)).toBe(2);
    await store.returnAttempt(id);
    expect((await open()).attempts).toBe(1);
  });

  it('keeps the first narration it is given', async () => {
    await store.addMessage(said('one'));
    const { id } = await open();
    expect(await store.saveNarration(id, 'first')).toBe('first');
    expect(await store.saveNarration(id, 'second', { gaveUp: true })).toBe('first');
    expect(await open()).toMatchObject({ narration: 'first', gaveUp: false });
  });

  it('cannot be finished before it has a narration', async () => {
    await store.addMessage(said('one'));
    const { id } = await open();
    await expect(store.finishTurn(id)).rejects.toThrow();
    expect((await open()).id).toBe(id);
  });

  it.each(OTHERS)('cannot be touched by %s', async (_case, other) => {
    await store.addMessage(said('one'));
    const { id } = await open();
    const theirs = gameStore(connection.db, other);
    await expect(theirs.startAttempt(id)).rejects.toThrow(/no such turn/);
    await expect(theirs.saveNarration(id, 'x')).rejects.toThrow(/no such turn/);
    await expect(theirs.runStep(id, { key: 'k', name: 'n', input: {} }, () => Promise.resolve(1))).rejects.toThrow(/no such turn/);
    await expect(theirs.recordUsage(id, 'fake', { model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })).rejects.toThrow();
    await theirs.returnAttempt(id);
    await store.saveNarration(id, 'mine');
    await expect(theirs.finishTurn(id)).rejects.toThrow(/no such turn/);
    expect(await open()).toMatchObject({ attempts: 0, narration: 'mine' });
    expect(await theirs.steps(id)).toEqual([]);
  });
});

describe('a step', () => {
  const step = { key: 'add_gm_note:1', name: 'add_gm_note', input: { text: 'The butler did it' } };
  const begin = async () => {
    await store.addMessage(said('one'));
    return (await open()).id;
  };

  it('is done once, and a repeat gets the first result', async () => {
    const id = await begin();
    const change = (game: { addNote: (text: string) => Promise<void> }) => game.addNote('The butler did it').then(() => ({ noted: [1, null] }));
    expect(await store.runStep(id, step, change)).toEqual({ noted: [1, null] });
    expect(await store.runStep(id, step, change)).toEqual({ noted: [1, null] });
    expect(await store.notes(10)).toEqual(['The butler did it']);
    expect(await store.steps(id)).toEqual([{ ...step, result: { noted: [1, null] } }]);
  });

  it('leaves nothing behind when it fails', async () => {
    const id = await begin();
    const change = async (game: { addNote: (text: string) => Promise<void> }) => {
      await game.addNote('x');
      throw new Error('no');
    };
    await expect(store.runStep(id, step, change)).rejects.toThrow('no');
    expect(await store.notes(10)).toEqual([]);
    expect(await store.steps(id)).toEqual([]);
  });

  it('is refused once the reply is written', async () => {
    const id = await begin();
    await store.saveNarration(id, 'x');
    await expect(store.runStep(id, step, () => Promise.resolve(1))).rejects.toThrow(/over/);
  });
});

describe('what later turns are told', () => {
  it('is the latest finished turns, oldest first', async () => {
    await play('one', 'reply 1');
    await play('two', 'reply 2', { private: true });
    await play('three', 'reply 3');
    await store.addMessage(said('now'));
    await open();
    expect((await store.history(2)).map((turn) => [turn.privateTo, texts(turn), turn.narration])).toEqual([
      [ANN, ['two'], 'reply 2'],
      [null, ['three'], 'reply 3'],
    ]);
  });

  it('is the latest notes, oldest first', async () => {
    await store.addMessage(said('one'));
    const { id } = await open();
    for (const text of ['a', 'b', 'c']) {
      await store.runStep(id, { key: text, name: 'add_gm_note', input: {} }, (game) => game.addNote(text).then(() => null));
    }
    expect(await store.notes(2)).toEqual(['b', 'c']);
  });

  it.each(OTHERS)('has nothing of %s', async (_case, other) => {
    await store.addMessage(said('one'));
    const { id } = await open();
    await store.runStep(id, { key: 'k', name: 'add_gm_note', input: {} }, (game) => game.addNote('secret').then(() => null));
    await store.saveNarration(id, 'x');
    await store.finishTurn(id);
    const theirs = gameStore(connection.db, other);
    expect(await theirs.history(10)).toEqual([]);
    expect(await theirs.notes(10)).toEqual([]);
  });
});

it('keeps the tokens used, with their game and turn', async () => {
  await store.addMessage(said('one'));
  const { id } = await open();
  await store.recordUsage(id, 'fake', { model: 'some-model', inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 });
  const found = await connection.db.execute(sql`
    select world_id, user_id, turn_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens from token_usage`);
  expect([...found]).toEqual([
    { world_id: GAME.worldId, user_id: GAME.userId, turn_id: id, provider: 'fake', model: 'some-model', input_tokens: 1, output_tokens: 2, cache_read_tokens: 3, cache_write_tokens: 4 },
  ]);
});
