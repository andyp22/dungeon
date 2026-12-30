import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../src/db/migrate';
import type { ChapterPlan, Plan } from '../src/dm/plan';
import { dungeonSchema, layOut } from '@dungeon/mapgen';
import type { Fight } from '@dungeon/shared';
import { fightKey } from '../src/dm/fight';
import { type DoneAction, type GameChanges, MESSAGES_PER_TURN, type NewMessage, gameStore, gamesWithWishes } from '../src/db/store';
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
  recap: false,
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
  await connection.db.execute(sql`truncate turns, player_messages, tool_calls, gm_notes, token_usage, roll_requests, events, npcs, summaries, player_actions, campaigns, chapters, encounters, clues, map_files, map_wishes, drawn_maps, places`);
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
    await expect(theirs.recordUsage(id, 'play', 'fake', { model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })).rejects.toThrow();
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
    const change = (game: Pick<GameChanges, 'addNote'>) => game.addNote('The butler did it').then(() => ({ noted: [1, null] }));
    expect(await store.runStep(id, step, change)).toEqual({ noted: [1, null] });
    expect(await store.runStep(id, step, change)).toEqual({ noted: [1, null] });
    expect(await store.notes(10)).toEqual([{ turnId: expect.any(String), text: 'The butler did it' }]);
    expect(await store.steps(id)).toEqual([{ ...step, result: { noted: [1, null] } }]);
  });

  it('leaves nothing behind when it fails', async () => {
    const id = await begin();
    const change = async (game: Pick<GameChanges, 'addNote'>) => {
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
    expect((await store.notes(2)).map(({ text }) => text)).toEqual(['b', 'c']);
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
  await store.recordUsage(id, 'summary', 'fake', { model: 'some-model', inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 });
  const found = await connection.db.execute(sql`
    select world_id, user_id, turn_id, purpose, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens from token_usage`);
  expect([...found]).toEqual([
    { world_id: GAME.worldId, user_id: GAME.userId, turn_id: id, purpose: 'summary', provider: 'fake', model: 'some-model', input_tokens: 1, output_tokens: 2, cache_read_tokens: 3, cache_write_tokens: 4 },
  ]);
});

describe('a step that changes something in Foundry', () => {
  const step = { key: 'apply_damage:1', name: 'apply_damage', input: { amount: 3 } };
  const hit = { kind: 'damage', data: { who: 'Tordek' }, secret: { dc: 15 }, hidden: false };
  const begin = async () => {
    await store.addMessage(said('one'));
    return (await open()).id;
  };

  it('is known before it is done, and is told apart from one that is done', async () => {
    const id = await begin();
    const { seq, done } = await store.openStep(id, step);
    expect(done).toBeUndefined();
    expect(await store.openStep(id, step)).toEqual({ seq });
    expect(await store.openSteps(id)).toEqual([{ ...step, seq }]);
    expect(await store.steps(id)).toEqual([]);
    expect(await store.closeStep(id, seq, { hp: 7 }, [hit])).toEqual({ hp: 7 });
    expect(await store.openSteps(id)).toEqual([]);
    expect(await store.steps(id)).toEqual([{ ...step, result: { hp: 7 } }]);
    // What was done, not what is asked for now.
    expect(await store.openStep(id, { ...step, input: { amount: 9 } })).toEqual({ seq, done: { value: { hp: 7 }, input: step.input } });
  });

  it('is recorded once: the first result and its events stay', async () => {
    const id = await begin();
    const { seq } = await store.openStep(id, step);
    await store.closeStep(id, seq, { hp: 7 }, [hit]);
    expect(await store.closeStep(id, seq, { hp: 1 }, [hit])).toEqual({ hp: 7 });
    expect(await rows('events')).toBe(1);
  });

  it('can be taken back while it is open, and its number is never given again', async () => {
    const id = await begin();
    const { seq } = await store.openStep(id, step);
    await store.dropStep(id, seq);
    const again = await store.openStep(id, step);
    expect(again.seq).toBeGreaterThan(seq);
    await store.closeStep(id, again.seq, 1, []);
    await store.dropStep(id, again.seq);
    expect(await store.steps(id)).toHaveLength(1);
  });

  it('is refused once the reply is written', async () => {
    const id = await begin();
    await store.saveNarration(id, 'x');
    await expect(store.openStep(id, step)).rejects.toThrow(/over/);
  });

  it.each(OTHERS)('cannot be touched by %s', async (_case, other) => {
    const id = await begin();
    const theirs = gameStore(connection.db, other);
    const { seq } = await store.openStep(id, step);
    await expect(theirs.openStep(id, step)).rejects.toThrow(/no such turn/);
    await expect(theirs.closeStep(id, seq, 1, [hit])).rejects.toThrow();
    await theirs.dropStep(id, seq);
    expect(await theirs.openSteps(id)).toEqual([]);
    expect(await store.openSteps(id)).toHaveLength(1);
  });
});

describe('a roll request', () => {
  const request = { requestId: 'turn-1-1', actorId: 'actor00000000001', roll: { kind: 'skill' as const, skill: 'prc' as const }, advantage: 'normal' as const };
  const roll = { formula: '1d20', total: 7, dice: [{ faces: 20, results: [{ result: 7, active: true }] }] };
  const begin = async ({ posted = true } = {}) => {
    await store.addMessage(said('one'));
    const { id } = await open();
    await store.addRollRequest(id, request);
    await store.addRollRequest(id, request);
    if (posted) await store.rollPosted(request.requestId, [ANN]);
    return id;
  };

  it('takes one answer, and shows it to who waits', async () => {
    await begin();
    expect(await store.rollStatus(request.requestId)).toMatchObject({ result: null, typedMs: null });
    const check = (open: { actorId: string; asked: string[] }) => (open.actorId === request.actorId && open.asked[0] === ANN ? null : 'no');
    expect(await store.answerRoll(request.requestId, [roll], check)).toBe('accepted');
    expect(await store.answerRoll(request.requestId, [{ ...roll, total: 20 }], check)).toMatch(/not open/);
    expect((await store.rollStatus(request.requestId)).result).toEqual([roll]);
    expect(await store.closeRoll(request.requestId)).toEqual([roll]);
  });

  it('refuses what does not fit, and stays open', async () => {
    await begin();
    expect(await store.answerRoll(request.requestId, [roll], () => 'it is forged')).toBe('it is forged');
    expect(await store.answerRoll(request.requestId, [roll], () => null)).toBe('accepted');
  });

  it('that was given up takes no answer', async () => {
    await begin();
    expect(await store.closeRoll(request.requestId)).toBeNull();
    expect(await store.answerRoll(request.requestId, [roll], () => null)).toMatch(/not open/);
  });

  it('that nobody made is not open, and one not yet confirmed has to wait', async () => {
    expect(await store.answerRoll('nothing', [roll], () => null)).toMatch(/not open/);
    await begin({ posted: false });
    await expect(store.answerRoll(request.requestId, [roll], () => null)).rejects.toThrow(/not confirmed/);
  });

  it('knows when someone who was asked types instead, and nobody else', async () => {
    await store.addMessage(said('early'));
    await begin();
    await store.addMessage(said('hm', { authorId: BOB }));
    expect((await store.rollStatus(request.requestId)).typedMs).toBeNull();
    await store.addMessage(said('can I run?'));
    expect((await store.rollStatus(request.requestId)).typedMs).toBeGreaterThanOrEqual(0);
  });

  // The clock of the database can be set back or forward, by seconds and more.
  const stamp = (table: 'player_messages' | 'player_actions', id: string, seconds: number) =>
    connection.db.execute(sql`update ${sql.identifier(table)} set created_at = (select posted_at from roll_requests) + make_interval(secs => ${seconds}) where ${sql.identifier(table === 'player_messages' ? 'message_id' : 'action_id')} = ${id}`);

  it('knows what came after the card, whatever the clock says', async () => {
    const early = said('early');
    await store.addMessage(early);
    const { id } = await open();
    const between = said('between');
    await store.addMessage(between);
    const action = did();
    await store.addAction(action);
    await store.addRollRequest(id, request);
    await store.rollPosted(request.requestId, [ANN]);
    await stamp('player_messages', between.messageId, 5);
    await stamp('player_actions', action.actionId, 5);
    expect((await store.rollStatus(request.requestId)).typedMs).toBeNull();

    const late = said('late');
    await store.addMessage(late);
    await stamp('player_messages', late.messageId, -5);
    expect((await store.rollStatus(request.requestId)).typedMs).toBeGreaterThan(0);
  });

  it('knows a roll on the sheet that was made after the card, whatever the clock says', async () => {
    await begin();
    const action = did({}, [request.requestId]);
    await store.addAction(action);
    await stamp('player_actions', action.actionId, -5);
    expect((await store.rollStatus(request.requestId)).typedMs).toBeGreaterThan(0);
  });

  it('notices a roll on the sheet of that character instead, but not a move', async () => {
    await begin();
    await store.addAction(did(moved));
    await store.addAction(did());
    await store.addAction(did({}, ['turn-1-2']));
    expect((await store.rollStatus(request.requestId)).typedMs).toBeNull();
    await store.addAction(did({}, [request.requestId]));
    expect((await store.rollStatus(request.requestId)).typedMs).toBeGreaterThanOrEqual(0);
  });

  describe('that a roll on the sheet may answer', () => {
    const accept = () => ({ verdict: 'accepted' as const });
    const by = { authorId: ANN, authorName: 'Ann', fromGm: false, creatureId: request.actorId, creatureName: 'Tordek', private: false, fight: 'f:1:c1' };
    const swing = (actionId: string, item: string | null = null) => ({ ...by, actionId, action: { kind: 'roll' as const, roll: 'attack', item, rolls: [roll], targets: [], cards: [request.requestId] } });
    const answer = (actionId: string, judge: Parameters<typeof store.answerFromSheet>[2], requestIds = [request.requestId]) => store.answerFromSheet(swing(actionId), requestIds, judge);
    const NOT = { answered: false, held: false, refusals: [] };

    it('takes it once, and knows it when it comes again', async () => {
      await begin();
      const seen: object[] = [];
      expect(await answer('m1', (open) => (seen.push(open), accept()))).toEqual({ ...NOT, answered: true });
      expect(seen).toEqual([{ actorId: request.actorId, asked: [ANN], request: { roll: request.roll, advantage: 'normal' } }]);
      expect(await store.rollStatus(request.requestId)).toMatchObject({ result: [roll], closed: true });
      // By then the card is closed, and the module does not name it any more.
      expect(await answer('m1', accept, [])).toEqual({ ...NOT, answered: true });
      expect(await answer('m2', accept)).toEqual(NOT);
    });

    it('goes on waiting for one that does not count, and knows why', async () => {
      await begin();
      expect(await answer('m1', () => ({ verdict: 'refused', why: 'no advantage', because: 'advantage' }))).toEqual({ answered: false, held: true, refusals: ['no advantage'] });
      expect(await store.rollStatus(request.requestId)).toMatchObject({ result: null, closed: false, because: 'advantage', misses: 1, typedMs: expect.any(Number) as number });
      expect(await answer('m2', () => ({ verdict: 'other' }))).toEqual(NOT);
      expect(await answer('m3', () => ({ verdict: 'refused', why: 'forged' }))).toMatchObject({ held: true, refusals: ['forged'] });
      expect(await store.rollStatus(request.requestId)).toMatchObject({ because: 'advantage', misses: 2 });
      expect(await answer('m4', accept)).toMatchObject({ answered: true });
    });

    it('answers the first card that it fits', async () => {
      const id = await begin();
      await store.addRollRequest(id, { ...request, requestId: 'turn-1-2', advantage: 'advantage' });
      await store.rollPosted('turn-1-2', [ANN]);
      const judge = ({ request: { advantage } }: { request: { advantage: string } }) => (advantage === 'advantage' ? accept() : { verdict: 'refused' as const, why: 'x' });
      expect(await answer('m1', judge, [request.requestId, 'turn-1-2'])).toMatchObject({ answered: true, held: false });
      expect((await store.rollStatus(request.requestId)).closed).toBe(false);
      expect((await store.rollStatus('turn-1-2')).closed).toBe(true);
    });

    it('has to come again while the card is not confirmed, and is left alone once it was given up', async () => {
      await begin({ posted: false });
      await expect(answer('m1', accept)).rejects.toThrow(/not confirmed/);
      await store.closeRoll(request.requestId);
      expect(await answer('m1', accept)).toEqual(NOT);
    });

    describe('is with that card and nothing a player did on their own', () => {
      const use = (actionId: string, changes: object = {}) => store.addAction({ ...by, actionId, action: { kind: 'use', item: 'Longsword', activity: 'attack', spellLevel: null, targets: [], cards: [request.requestId], ...changes } });
      const heard = async (id: string) => (await store.actionsFor(id)).own.map(({ actionId }) => actionId);

      // Clicking a weapon on the sheet posts its use first, and then the roll.
      it.each([
        ['answers', accept],
        ['does not count', () => ({ verdict: 'refused' as const, why: 'x', because: 'advantage' as const })],
      ])('with the use of the item, if it %s', async (_case, judge) => {
        const id = await begin({ posted: false });
        await use('before', { cards: [] });
        // The player can be faster than the word that the card is there.
        await use('mine', { spellLevel: 1, spent: true });
        await store.rollPosted(request.requestId, [ANN]);
        await use('late', { spellLevel: 2, spent: true });
        await use('potion', { item: 'Potion' });
        await stamp('player_actions', 'before', 5);
        await stamp('player_actions', 'late', -5);
        await store.answerFromSheet(swing('m1', 'Longsword'), [request.requestId], judge);
        expect(await heard(id)).toEqual(['before', 'potion']);
        expect((await store.takeActions(id)).map(({ actionId }) => actionId)).toEqual(['before', 'potion']);
        expect(await store.spentFor(request.requestId)).toEqual([{ item: 'Longsword', spellLevel: 1 }, { item: 'Longsword', spellLevel: 2 }]);

        // Nor in a later turn of the same round.
        await store.saveNarration(id, 'x');
        await store.finishTurn(id);
        expect(await store.settlesIn(60_000)).toBeNull();
        await store.addMessage(said('two'));
        const { id: next } = await open();
        expect(await heard(next)).toEqual([]);
        expect((await store.settledInRound(next, ['f:1:c1'])).actions.map(({ actionId }) => actionId)).toEqual(['before', 'potion']);
      });

      it('and one that took nothing is not told of', async () => {
        await begin();
        await use('mine');
        await store.answerFromSheet(swing('m1', 'Longsword'), [request.requestId], accept);
        expect(await store.spentFor(request.requestId)).toEqual([]);
      });
    });

    it.each(OTHERS)('answers nothing for %s', async (_case, other) => {
      await begin();
      const theirs = gameStore(connection.db, other);
      expect(await theirs.answerFromSheet(swing('m1'), [request.requestId], accept)).toEqual(NOT);
      await answer('m1', accept);
      expect(await theirs.answerFromSheet(swing('m1'), [], accept)).toEqual(NOT);
      expect(await theirs.spentFor(request.requestId)).toEqual([]);
    });
  });

  it('does not take a message for an answer that waited before the card was there', async () => {
    const id = await begin({ posted: false });
    await store.addMessage(said('and another thing'));
    await store.rollPosted(request.requestId, [ANN]);
    expect((await store.rollStatus(request.requestId)).typedMs).toBeNull();
    expect(id).toBeTruthy();
  });

  it.each(OTHERS)('does not notice what the same player types in the game of %s', async (_case, other) => {
    await begin();
    await gameStore(connection.db, other).addMessage(said('hello there'));
    expect((await store.rollStatus(request.requestId)).typedMs).toBeNull();
  });

  it('keeps the time and the players of its first card when that is confirmed again', async () => {
    await begin();
    await connection.db.execute(sql`update roll_requests set posted_at = now() - interval '1 hour'`);
    await store.rollPosted(request.requestId, [BOB]);
    expect((await store.rollStatus(request.requestId)).waitedMs).toBeGreaterThan(3_000_000);
    const asked: string[][] = [];
    await store.answerRoll(request.requestId, [roll], (open) => (asked.push(open.asked), null));
    expect(asked).toEqual([[ANN]]);
  });

  it('that is closed at the same moment waits for that, and is then not open', async () => {
    await begin();
    let answered: Promise<string> | undefined;
    await connection.db.transaction(async (tx) => {
      await tx.execute(sql`update roll_requests set closed_at = now()`);
      answered = store.answerRoll(request.requestId, [roll], () => null);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await answered).toMatch(/not open/);
    expect((await store.rollStatus(request.requestId)).result).toBeNull();
  });

  it.each(OTHERS)('is not there for %s', async (_case, other) => {
    await begin();
    const theirs = gameStore(connection.db, other);
    expect(await theirs.answerRoll(request.requestId, [roll], () => null)).toMatch(/not open/);
    await expect(theirs.rollStatus(request.requestId)).rejects.toThrow();
    expect(await theirs.closeRoll(request.requestId)).toBeNull();
    expect((await store.rollStatus(request.requestId)).closed).toBe(false);
  });
});

describe('what happened', () => {
  it('is told with the turn it happened in', async () => {
    await store.addMessage(said('one'));
    const { id } = await open();
    const { seq } = await store.openStep(id, { key: 'k', name: 'n', input: {} });
    const happened = [{ kind: 'roll', data: { total: 7 }, secret: { dc: 10 }, hidden: false }, { kind: 'npc_roll', data: { total: 3 }, hidden: true }];
    await store.closeStep(id, seq, 1, happened);
    await store.saveNarration(id, 'x');
    await store.finishTurn(id);
    const [turn] = await store.history(10);
    expect(turn?.events).toEqual([happened[0], { ...happened[1], secret: null }]);
  });
});

describe('the people of the world', () => {
  const save = async (npc: { name: string; notes?: string; agenda?: string }, key: string) => {
    if (!(await store.openTurn())) await store.addMessage(said('one'));
    return store.runStep((await open()).id, { key, name: 'update_npc', input: {} }, ({ saveNpc }) => saveNpc(npc).then(() => null));
  };

  it('are kept by name, and a change leaves the rest as it was', async () => {
    await save({ name: 'Old Meg', notes: 'Runs the inn', agenda: 'Sell the ring' }, 'a');
    await save({ name: 'Bram', notes: 'A guard' }, 'b');
    await save({ name: 'old meg ', agenda: 'Flee' }, 'c');
    expect(await store.npcs(10)).toEqual([
      { name: 'Bram', notes: 'A guard', agenda: null },
      { name: 'Old Meg', notes: 'Runs the inn', agenda: 'Flee' },
    ]);
    expect(await store.npcs(1)).toHaveLength(1);
  });

  it.each(OTHERS)('are not those of %s', async (_case, other) => {
    await save({ name: 'Old Meg', notes: 'x' }, 'a');
    expect(await gameStore(connection.db, other).npcs(10)).toEqual([]);
  });
});

describe('the places of the world', () => {
  const VALE = { id: 'scene00000000001', name: 'Vale' };
  const save = async (place: { name?: string; hex?: { col: number; row: number }; map?: typeof VALE; holds: string }, key: string) => {
    if (!(await store.openTurn())) await store.addMessage(said('one'));
    return store.runStep((await open()).id, { key, name: 'save_place', input: {} }, ({ savePlace }) => savePlace(place).then(() => null));
  };

  it('are kept by their hex, or by their name, and saying more replaces what was there', async () => {
    await save({ map: VALE, hex: { col: 3, row: 4 }, name: 'Tower', holds: 'Ruins' }, 'a');
    await save({ name: 'Old Mill', holds: 'Empty' }, 'b');
    await save({ map: VALE, hex: { col: 3, row: 4 }, holds: 'Ruins, searched' }, 'c');
    await save({ name: 'old mill ', holds: 'Burnt' }, 'd');
    expect(await store.places(10)).toEqual([
      { name: 'Tower', hex: { col: 3, row: 4 }, map: VALE, holds: 'Ruins, searched' },
      { name: 'old mill', hex: null, map: null, holds: 'Burnt' },
    ]);
    expect(await store.places(1)).toHaveLength(1);
  });

  it('keep the same hex of two maps apart', async () => {
    await save({ map: VALE, hex: { col: 3, row: 4 }, holds: 'Ruins' }, 'a');
    await save({ map: { id: 'scene00000000002', name: 'Fen' }, hex: { col: 3, row: 4 }, holds: 'Reeds' }, 'b');
    expect((await store.places(10)).map(({ holds }) => holds)).toEqual(['Ruins', 'Reeds']);
  });

  it('are one place, whether it is saved by its name or its hex', async () => {
    await save({ name: 'Tower', holds: 'Heard of' }, 'a');
    await save({ map: VALE, hex: { col: 3, row: 4 }, name: 'tower', holds: 'Ruins' }, 'b');
    await save({ name: 'Tower', holds: 'Burnt' }, 'c');
    expect(await store.places(10)).toEqual([{ name: 'Tower', hex: { col: 3, row: 4 }, map: VALE, holds: 'Burnt' }]);
  });

  it.each(OTHERS)('are not those of %s', async (_case, other) => {
    await save({ name: 'Old Mill', holds: 'x' }, 'a');
    expect(await gameStore(connection.db, other).places(10)).toEqual([]);
  });
});

describe('a campaign', () => {
  const agreement = { setting: 'Marsh, grim', play: 'Puzzles', leaveOut: 'Spiders', length: 'Short', character: 'Tordek, a dwarf', companions: 'One' };
  const start = async (key: string, what = agreement) => {
    if (!(await store.openTurn())) await store.addMessage(said('one'));
    return store.runStep((await open()).id, { key, name: 'start_campaign', input: what }, ({ startCampaign }) => startCampaign(what));
  };

  it('is not there until it is started, and then asks to be planned', async () => {
    expect(await store.campaign()).toBeNull();
    expect(await start('a')).toBe(true);
    expect(await gameStore(connection.db, GAME).campaign()).toEqual({ agreement, planRequested: true, planned: false, book: false });
  });

  it('is the only one: a second changes nothing', async () => {
    await start('a');
    expect(await start('b', { ...agreement, setting: 'Desert' })).toBe(false);
    expect(await store.campaign()).toEqual({ agreement, planRequested: true, planned: false, book: false });
    expect(await rows('campaigns')).toBe(1);
  });

  it('is not kept when its step fails', async () => {
    await store.addMessage(said('one'));
    const { id } = await open();
    const change = async ({ startCampaign }: GameChanges) => {
      await startCampaign(agreement);
      throw new Error('no');
    };
    await expect(store.runStep(id, { key: 'a', name: 'start_campaign', input: agreement }, change)).rejects.toThrow('no');
    expect(await store.campaign()).toBeNull();
  });

  it.each(OTHERS)('is not that of %s, which can have its own', async (_case, other) => {
    await start('a');
    const theirs = gameStore(connection.db, other);
    expect(await theirs.campaign()).toBeNull();
    await theirs.addMessage(said('one'));
    const { id } = await open(theirs);
    expect(await theirs.runStep(id, { key: 'a', name: 'start_campaign', input: {} }, ({ startCampaign }) => startCampaign({ ...agreement, setting: 'Desert' }))).toBe(true);
    expect((await store.campaign())?.agreement.setting).toBe('Marsh, grim');
  });
});

describe('the plan of a campaign', () => {
  const agreement = { setting: 'Marsh', play: 'Puzzles', leaveOut: 'nothing', length: 'Short', character: 'Tordek', companions: 'None' };
  const plan: Plan = {
    goal: { aim: 'Aim', win: 'Win', lose: 'Lose', told: false, howToWorkItOut: 'By asking' },
    outline: { truth: 'Truth', opponent: 'Opponent', opponentAim: 'More', chapters: [{ title: 'One', purpose: 'P1', place: 'Here', leadsToGoal: 'L1' }, { title: 'Two', purpose: 'P2', place: 'There', leadsToGoal: 'L2' }] },
    chapter: { places: [{ name: 'Mill', description: 'Old' }], ifNothing: 'Rain', onward: 'North', rewards: 'Bread' },
    clues: [{ name: 'Boot', chapter: 2, toGoal: true, conclusion: 'He left', place: 'Mill', clue: 'A boot' }],
    people: [{ name: 'Meg', notes: 'Miller', agenda: 'Flour' }],
    encounters: [{ name: 'Rats', monsters: [{ entry: 'Compendium.x.y.Actor.z', name: 'Rat', count: 3, cr: 0, xp: 10 }], ground: 'Cellar', want: 'Grain', giveUp: 'At half', map: 'A cellar', mapId: 'cellar.dd2vtt', rating: 'easy', adjustedXp: 60 }],
  };
  /** A campaign that waits to be planned, and the turn that plans it. */
  async function wanted(of = store) {
    await of.addMessage(said('one'));
    const first = await open(of);
    await of.runStep(first.id, { key: 'a', name: 'start_campaign', input: agreement }, ({ startCampaign }) => startCampaign(agreement));
    await of.saveNarration(first.id, 'Agreed.');
    await of.finishTurn(first.id);
    return open(of);
  }

  it('is made in a turn of its own, before what players have written meanwhile is answered', async () => {
    await store.addMessage(said('one'));
    const first = await open();
    await store.runStep(first.id, { key: 'a', name: 'start_campaign', input: agreement }, ({ startCampaign }) => startCampaign(agreement));
    await store.addMessage(said('meanwhile'));
    expect((await open()).id).toBe(first.id);
    await store.saveNarration(first.id, 'Agreed.');
    await store.finishTurn(first.id);
    const planning = await open();
    expect(planning).toMatchObject({ kind: 'plan', privateTo: null, messages: [], fight: null });
    expect((await gameStore(connection.db, GAME).openTurn())?.id).toBe(planning.id);
  });

  it('has a draft that stays until the plan is finished, and is no plan before', async () => {
    const { id } = await wanted();
    expect(await store.planDraft()).toEqual({ clues: [], people: [], encounters: [] });
    await store.savePlanDraft(id, { ...plan, chapter: plan.chapter });
    expect(await gameStore(connection.db, GAME).planDraft()).toEqual(plan);
    expect(await store.plan()).toBeNull();
    expect(await store.npcs(10)).toEqual([]);
    expect(await rows('chapters')).toBe(0);
  });

  it('is saved whole, once, with its people among those the DM runs', async () => {
    const { id } = await wanted();
    await store.savePlanDraft(id, plan);
    expect(await store.finishPlan(id, plan)).toBe(true);
    expect(await store.finishPlan(id, { ...plan, goal: { ...plan.goal, aim: 'Other' } })).toBe(false);
    expect(await store.campaign()).toEqual({ agreement, planRequested: false, planned: true, book: false });
    expect(await gameStore(connection.db, GAME).plan()).toEqual({
      goal: plan.goal,
      outline: { truth: 'Truth', opponent: 'Opponent', opponentAim: 'More' },
      chapters: [{ number: 1, ...plan.outline.chapters[0], detail: plan.chapter, ending: null }, { number: 2, ...plan.outline.chapters[1], detail: null, ending: null }],
      clues: plan.clues.map((clue) => ({ ...clue, found: false })),
      encounters: [{ chapter: 1, ...plan.encounters[0] }],
    });
    expect(await store.npcs(10)).toEqual([{ name: 'Meg', notes: 'Miller', agenda: 'Flour' }]);
    expect(await store.planDraft()).toEqual({ clues: [], people: [], encounters: [] });
    for (const table of ['chapters', 'encounters', 'clues']) expect(await rows(table)).toBe(table === 'chapters' ? 2 : 1);
  });

  // One monster against a party of one or two counts one and a half times.
  it('keeps experience points that are not whole', async () => {
    const { id } = await wanted();
    const encounters = plan.encounters.map((encounter) => ({ ...encounter, adjustedXp: 37.5 }));
    await store.savePlanDraft(id, { ...plan, encounters });
    expect(await store.finishPlan(id, { ...plan, encounters })).toBe(true);
    expect((await store.plan())?.encounters).toMatchObject([{ adjustedXp: 37.5 }]);
  });

  it('is not saved in part', async () => {
    const { id } = await wanted();
    const twice = { ...plan, clues: [...plan.clues, ...plan.clues] };
    await expect(store.finishPlan(id, twice)).rejects.toThrow();
    expect(await store.plan()).toBeNull();
    expect(await store.campaign()).toMatchObject({ planRequested: true, planned: false });
    expect(await rows('chapters')).toBe(0);
  });

  it.each(OTHERS)('is not seen or changed by %s', async (_case, other) => {
    const { id } = await wanted();
    await store.savePlanDraft(id, plan);
    const theirs = gameStore(connection.db, other);
    expect(await theirs.planDraft()).toEqual({ clues: [], people: [], encounters: [] });
    await expect(theirs.finishPlan(id, plan)).rejects.toThrow();
    await expect(theirs.savePlanDraft(id, plan)).rejects.toThrow();
    await store.finishPlan(id, plan);
    expect(await theirs.plan()).toBeNull();
    expect(await theirs.npcs(10)).toEqual([]);
  });

  it('can be given up, which keeps the draft, and be asked for again', async () => {
    const { id } = await wanted();
    await store.savePlanDraft(id, plan);
    expect(await store.failPlan(id, 'No plan.')).toBe('No plan.');
    expect(await store.campaign()).toEqual({ agreement, planRequested: false, planned: false, book: false });
    await store.finishTurn(id);
    expect(await store.openTurn()).toBeNull();

    await store.addMessage(said('try again'));
    const next = await open();
    expect(await store.runStep(next.id, { key: 'b', name: 'plan_campaign', input: {} }, ({ requestPlan }) => requestPlan())).toBe(true);
    await store.saveNarration(next.id, 'On it.');
    await store.finishTurn(next.id);
    const planning = await open();
    expect(planning.kind).toBe('plan');
    expect(await store.planDraft()).toEqual(plan);
  });

  it('is not asked for when there is one, or one is wanted already', async () => {
    const { id } = await wanted();
    const ask = (turn: string, key: string) => store.runStep(turn, { key, name: 'plan_campaign', input: {} }, ({ requestPlan }) => requestPlan());
    expect(await ask(id, 'b')).toBe(false);
    await store.finishPlan(id, plan);
    expect(await ask(id, 'c')).toBe(false);
    expect(await store.campaign()).toMatchObject({ planRequested: false, planned: true });
  });

  /** A planned campaign, and the turn under way, which opens it. */
  async function planned() {
    const { id } = await wanted();
    await store.finishPlan(id, plan);
    await store.saveNarration(id, 'Planned.');
    await store.finishTurn(id);
    return open();
  }
  let keys = 0;
  const step = <Result>(turnId: string, change: (changes: GameChanges) => Promise<Result>) =>
    store.runStep(turnId, { key: `k${++keys}`, name: 'x', input: {} }, change) as Promise<Result>;
  const complete = (turnId: string, number: number, ending = 'They left.') => step(turnId, ({ completeChapter }) => completeChapter(number, ending));
  const askAgain = (turnId: string) => step(turnId, ({ requestPlan }) => requestPlan());
  const end = async (id: string) => {
    await store.saveNarration(id, 'x');
    await store.finishTurn(id);
  };
  const chapterPlan: ChapterPlan = {
    chapter: { places: [{ name: 'Weir', description: 'Loud' }], ifNothing: 'Flood', onward: 'Home', rewards: 'Fish' },
    clues: [{ name: 'Boot', chapter: 2, toGoal: true, conclusion: 'He fled', place: 'Weir', clue: 'Two boots' }, { name: 'Reed', chapter: 2, toGoal: false, conclusion: 'c', place: 'p', clue: 'a reed' }],
    people: [{ name: 'Ned', notes: 'Eel man', agenda: 'Eels' }],
    encounters: [{ ...plan.encounters[0]!, name: 'Eels' }],
  };

  it('is opened by the DM in a turn of its own, without anyone having to ask, once', async () => {
    const opening = await planned();
    expect(opening).toMatchObject({ kind: 'play', opening: true, privateTo: null, messages: [] });
    expect((await gameStore(connection.db, GAME).openTurn())).toMatchObject({ id: opening.id, opening: true });
    await end(opening.id);
    expect(await store.openTurn()).toBeNull();
    await store.addMessage(said('Hello'));
    expect(await open()).toMatchObject({ opening: false });
  });

  it('is opened by the turn that answers what was written in public meanwhile', async () => {
    const { id } = await wanted();
    await store.addMessage(said('Ready?'));
    await store.finishPlan(id, plan);
    await end(id);
    expect(await open()).toMatchObject({ opening: true, messages: [{ text: 'Ready?' }] });
  });

  it('is not opened in private or by a recap, which are answered first', async () => {
    const { id } = await wanted();
    await store.addMessage(said('Psst', { private: true }));
    await store.addMessage(said('recap', { recap: true }));
    await store.finishPlan(id, plan);
    await end(id);
    for (const expected of [{ privateTo: ANN, opening: false }, { kind: 'recap', opening: false }, { kind: 'play', opening: true, messages: [] }]) {
      const turn = await open();
      expect(turn).toMatchObject(expected);
      await end(turn.id);
    }
    expect(await store.openTurn()).toBeNull();
  });

  it('is still to be opened after a turn that gave up on it, by the next one a player asks for', async () => {
    const first = await planned();
    await store.saveNarration(first.id, 'No answer.', { gaveUp: true });
    await store.finishTurn(first.id);
    // Not tried again by itself.
    expect(await store.openTurn()).toBeNull();
    for (const [message, opening] of [[said('Psst', { private: true }), false], [said('recap', { recap: true }), false], [said('Well?'), true], [said('And?'), false]] as const) {
      await store.addMessage(message);
      const turn = await open();
      expect(turn.opening).toBe(opening);
      await end(turn.id);
    }
  });

  it('keeps which clues are found', async () => {
    const { id } = await planned();
    expect(await step(id, ({ findClue }) => findClue(' boot '))).toEqual({ found: true });
    expect(await step(id, ({ findClue }) => findClue('Boot'))).toEqual({ found: true });
    expect(await step(id, ({ findClue }) => findClue('Nose'))).toEqual({ found: false, clues: ['Boot'] });
    expect((await store.plan())?.clues).toMatchObject([{ name: 'Boot', found: true }]);
  });

  it('ends a chapter once, and asks for the plan of the next', async () => {
    const { id } = await planned();
    expect(await complete(id, 2)).toMatchObject({ outcome: 'refused' });
    expect(await complete(id, 1)).toEqual({ outcome: 'next' });
    expect((await store.plan())?.chapters.map(({ ending }) => ending)).toEqual(['They left.', null]);
    expect(await store.campaign()).toMatchObject({ planRequested: true, planned: true });
    // A turn that is tried again, in other words, ends no second chapter.
    expect(await complete(id, 1, 'Gone.')).toEqual({ outcome: 'already' });
    expect(await complete(id, 2)).toMatchObject({ outcome: 'refused' });
    expect((await store.plan())?.chapters.map(({ ending }) => ending)).toEqual(['They left.', null]);
    await end(id);
    expect(await open()).toMatchObject({ kind: 'plan' });
  });

  it('saves the plan of the next chapter whole, with what it revised', async () => {
    const { id } = await planned();
    await step(id, ({ findClue }) => findClue('Boot'));
    await complete(id, 1);
    await end(id);
    const planning = await open();
    await store.savePlanDraft(planning.id, { clues: [], people: [], encounters: [], chapter: chapterPlan.chapter });
    const later = [{ title: 'Two anew', purpose: 'P', place: 'Q', leadsToGoal: 'L' }, { title: 'Three', purpose: 'P', place: 'Q', leadsToGoal: 'L' }];
    await expect(store.finishChapter(planning.id, { ...chapterPlan, later, clues: [...chapterPlan.clues, ...chapterPlan.clues.map((clue) => ({ ...clue, chapter: null as unknown as number }))] })).rejects.toThrow();
    expect((await store.plan())?.chapters).toHaveLength(2);
    expect(await store.finishChapter(planning.id, { ...chapterPlan, later })).toBe(true);
    expect(await store.finishChapter(planning.id, chapterPlan)).toBe(false);
    const saved = await gameStore(connection.db, GAME).plan();
    expect(saved?.goal).toEqual(plan.goal);
    expect(saved?.chapters).toEqual([
      { number: 1, ...plan.outline.chapters[0], detail: plan.chapter, ending: 'They left.' },
      { number: 2, ...later[0], detail: chapterPlan.chapter, ending: null },
      { number: 3, ...later[1], detail: null, ending: null },
    ]);
    // What was found stays as it was, whatever a draft from before says of it.
    expect(saved?.clues).toEqual([{ ...plan.clues[0], found: true }, { ...chapterPlan.clues[1], found: false }]);
    expect(saved?.encounters).toMatchObject([{ chapter: 1, name: 'Rats' }, { chapter: 2, name: 'Eels' }]);
    expect(await store.npcs(10)).toMatchObject([{ name: 'Meg' }, { name: 'Ned' }]);
    expect(await store.campaign()).toMatchObject({ planRequested: false, planned: true });
    expect(await store.planDraft()).toEqual({ clues: [], people: [], encounters: [] });
    // Only the first chapter is opened by itself.
    await end(planning.id);
    expect(await store.openTurn()).toBeNull();
  });

  it('keeps the chapters as they were when none were revised', async () => {
    const { id } = await planned();
    await complete(id, 1);
    await end(id);
    const planning = await open();
    await store.finishChapter(planning.id, chapterPlan);
    expect((await store.plan())?.chapters).toMatchObject([{ title: 'One' }, { title: 'Two', detail: chapterPlan.chapter }]);
  });

  it('goes on to the end without a plan of a chapter, which can be asked for again', async () => {
    const { id } = await planned();
    expect(await askAgain(id)).toBe(false);
    await complete(id, 1);
    await end(id);
    const failed = await open();
    await store.savePlanDraft(failed.id, { ...plan });
    await store.failPlan(failed.id, 'No plan.');
    await store.finishTurn(failed.id);
    await store.addMessage(said('go on'));
    const playing = await open();
    expect(await askAgain(playing.id)).toBe(true);
    // The draft is that of the same chapter still.
    expect(await store.planDraft()).toEqual(plan);
    await end(playing.id);
    const again = await open();
    await store.failPlan(again.id, 'No plan.');
    await store.finishTurn(again.id);
    await store.addMessage(said('on'));
    const last = await open();
    expect(await complete(last.id, 2)).toEqual({ outcome: 'over' });
    expect(await complete(last.id, 2)).toEqual({ outcome: 'already' });
    expect(await askAgain(last.id)).toBe(false);
    expect(await store.campaign()).toMatchObject({ planRequested: false, planned: true });
  });

  it('does not keep the draft of one chapter for the next', async () => {
    const { id } = await planned();
    const three = { number: 3, title: 'T', purpose: 'p', place: 'p', leadsToGoal: 'l' };
    await connection.db.execute(sql`insert into chapters (world_id, user_id, number, title, purpose, place, leads_to_goal) values (${GAME.worldId}, ${GAME.userId}, ${three.number}, 'T', 'p', 'p', 'l')`);
    await complete(id, 1);
    await end(id);
    const failed = await open();
    await store.savePlanDraft(failed.id, plan);
    await store.failPlan(failed.id, 'No plan.');
    await store.finishTurn(failed.id);
    await store.addMessage(said('go on'));
    expect(await complete((await open()).id, 2)).toEqual({ outcome: 'next' });
    expect(await store.planDraft()).toEqual({ clues: [], people: [], encounters: [] });
  });

  it.each(OTHERS)('has chapters and clues that %s cannot change', async (_case, other) => {
    await end((await planned()).id);
    const theirs = gameStore(connection.db, other);
    await theirs.addMessage(said('one'));
    const { id } = await open(theirs);
    const run = (key: string, change: (changes: GameChanges) => Promise<unknown>) => theirs.runStep(id, { key, name: 'x', input: {} }, change);
    expect(await run('a', ({ completeChapter }) => completeChapter(1, 'x'))).toMatchObject({ outcome: 'refused' });
    expect(await run('b', ({ findClue }) => findClue('Boot'))).toEqual({ found: false, clues: [] });
    expect((await store.plan())?.chapters[0]?.ending).toBeNull();
    expect((await store.plan())?.clues[0]?.found).toBe(false);
  });

  describe('the maps it has drawn', () => {
    const draw = dungeonSchema.parse({ rooms: [{ key: 'den', size: 'medium' }], links: [], entrance: 'den' });

    it('are kept with the plan, and are those of their encounters', async () => {
      const encounters = plan.encounters.map((encounter) => {
        return { ...encounter, mapId: undefined, draw, drawSeed: 'a seed' };
      });
      const { id } = await wanted();
      expect(await store.finishPlan(id, { ...plan, encounters })).toBe(true);
      const [map] = await store.drawnMaps();
      expect(map).toMatchObject({ spec: draw, seed: 'a seed', layout: layOut(draw, 'a seed') });
      expect((await store.plan())?.encounters).toMatchObject([{ mapId: `drawn:${map?.name}` }]);
    });
  });

  describe('the maps it wishes for', () => {
    const wished = (name: string, shape: 'wide' | 'tall' = 'wide') => ({ ...plan.encounters[0]!, name, mapId: undefined, paint: { picture: `SECRET ${name}`, shape } });
    const painted = { file: 'x.png', columns: 30, rows: 20 };
    async function withWishes(encounters = [wished('Ford'), wished('Tor', 'tall'), { ...plan.encounters[0]!, name: 'Cellar' }]) {
      const turn = await wanted();
      await store.finishPlan(turn.id, { ...plan, encounters });
      return turn;
    }
    const names = async () => (await store.mapWishes()).map(({ name }) => name);

    it('are kept when the plan is finished, under names that say nothing', async () => {
      await withWishes();
      const wishes = await store.mapWishes();
      expect(wishes).toEqual([
        { name: expect.stringMatching(/^[a-f0-9]{32}$/), picture: 'SECRET Ford', shape: 'wide', started: false, generationId: null, painted: null },
        { name: expect.stringMatching(/^[a-f0-9]{32}$/), picture: 'SECRET Tor', shape: 'tall', started: false, generationId: null, painted: null },
      ]);
      expect(await store.wishedMaps()).toBe(2);
      expect((await store.plan())?.encounters.map(({ mapId }) => mapId)).toEqual([undefined, undefined, 'cellar.dd2vtt']);
    });

    it('are started once, and remember what was generated', async () => {
      await withWishes();
      const [ford = '', tor = ''] = await names();
      expect(await store.recordGeneration(ford, 'gen-1')).toBe(false);
      expect(await store.startPainting(ford)).toBe('go');
      expect(await store.startPainting(ford)).toBe('started');
      expect(await store.recordGeneration(ford, 'gen-1')).toBe(true);
      expect(await store.recordGeneration(ford, 'gen-1')).toBe(true);
      expect(await store.recordGeneration(ford, 'gen-2')).toBe(false);
      expect(await store.startPainting(ford)).toBe('recorded');
      expect((await store.mapWishes())[0]).toMatchObject({ started: true, generationId: 'gen-1' });
      expect(await store.startPainting('0'.repeat(32))).toBe('unknown');
      expect(await store.startPainting(tor)).toBe('go');
      expect(await store.releasePainting(tor)).toBe(true);
      expect(await store.startPainting(tor)).toBe('go');
    });

    it('give up a recorded generation, which was paid for, only when told to', async () => {
      await withWishes();
      const [ford = ''] = await names();
      await store.startPainting(ford);
      await store.recordGeneration(ford, 'gen-1');
      expect(await store.releasePainting(ford)).toBe(false);
      expect((await store.mapWishes())[0]).toMatchObject({ generationId: 'gen-1' });
      expect(await store.releasePainting(ford, { dropGeneration: true })).toBe(true);
      expect((await store.mapWishes())[0]).toMatchObject({ started: false, generationId: null });
    });

    it('whose picture is gone can be saved again, or forgotten to be painted anew', async () => {
      await withWishes();
      const [ford = ''] = await names();
      await store.startPainting(ford);
      await store.recordGeneration(ford, 'gen-1');
      await store.finishPainting(ford, painted);
      expect(await store.finishPainting(ford, { ...painted, file: 'y.png' }, { replace: true })).toBe(true);
      expect(await store.releasePainting(ford, { gone: true })).toBe(false);
      expect(await store.releasePainting(ford, { gone: true, dropGeneration: true })).toBe(true);
      expect((await store.mapWishes())[0]).toMatchObject({ started: false, generationId: null, painted: null });
      expect(await store.startPainting(ford)).toBe('go');
    });

    it('that were begun and released stay, though their chapter has ended', async () => {
      const { id } = await withWishes();
      const [, tor = ''] = await names();
      await store.startPainting(tor);
      await complete(id, 1);
      await end(id);
      expect(await store.releasePainting(tor)).toBe(true);
      expect(await names()).toEqual([tor]);
      expect(await store.wishedMaps()).toBe(0);
      expect(await store.startPainting(tor)).toBe('go');
      expect(await store.releasePainting(tor)).toBe(true);
      const planning = await open();
      await store.finishChapter(planning.id, { ...chapterPlan, encounters: [] });
      expect(await names()).toEqual([tor]);
    });

    it('once painted, is the map of the encounter that wished for it', async () => {
      await withWishes();
      const [ford = ''] = await names();
      expect(await store.finishPainting(ford, painted)).toBe(true);
      expect(await store.finishPainting(ford, { ...painted, file: 'y.png' })).toBe(false);
      expect(await store.startPainting(ford)).toBe('painted');
      expect(await store.releasePainting(ford)).toBe(false);
      expect((await store.mapWishes())[0]).toMatchObject({ painted });
      expect((await store.plan())?.encounters.map(({ mapId }) => mapId)).toEqual([`painted:${ford}`, undefined, 'cellar.dd2vtt']);
      expect(await store.wishedMaps()).toBe(1);
    });

    it('that were not begun are dropped with their chapter, and those paid for are not', async () => {
      const { id } = await withWishes();
      const [, tor = ''] = await names();
      await store.startPainting(tor);
      await complete(id, 1);
      await end(id);
      // Nothing of a chapter that has ended is worth painting, but what was begun may have been paid for.
      expect(await names()).toEqual([tor]);
      expect(await store.wishedMaps()).toBe(0);
      const planning = await open();
      await store.finishChapter(planning.id, { ...chapterPlan, encounters: [wished('Weir')] });
      expect((await store.mapWishes()).map(({ picture }) => picture)).toEqual(['SECRET Tor', 'SECRET Weir']);
      expect(await store.wishedMaps()).toBe(1);
    });

    it.each(OTHERS)('are not those of %s', async (_case, other) => {
      await withWishes();
      const theirs = gameStore(connection.db, other);
      const [ford = ''] = await names();
      expect(await theirs.mapWishes()).toEqual([]);
      expect(await theirs.wishedMaps()).toBe(0);
      expect(await theirs.startPainting(ford)).toBe('unknown');
      expect(await theirs.finishPainting(ford, painted)).toBe(false);
      expect(await theirs.releasePainting(ford)).toBe(false);
      expect((await store.mapWishes())[0]).toMatchObject({ started: false, painted: null });
    });

    it('can be found by game, with nothing but counts', async () => {
      await withWishes();
      expect(await gamesWithWishes(connection.db)).toEqual([GAME]);
    });
  });
});

describe('summaries', () => {
  it('replace the turns they cover', async () => {
    for (const text of ['one', 'two', 'three']) await play(text, `reply to ${text}`);
    const old = await store.unsummarised(10);
    expect(old.map((turn) => texts(turn))).toEqual([['one'], ['two'], ['three']]);
    const upTo = old[1]?.seq ?? 0;
    await store.saveSummaries(upTo, [{ audience: null, audienceName: null, text: 'So far' }, { audience: ANN, audienceName: 'Ann', text: 'Secretly' }]);
    await store.saveSummaries(upTo, [{ audience: null, audienceName: null, text: 'Again' }]);
    expect(await store.summaries()).toEqual(expect.arrayContaining([
      { audience: null, audienceName: null, text: 'So far' }, { audience: ANN, audienceName: 'Ann', text: 'Secretly' },
    ]));
    expect((await store.unsummarised(10)).map((turn) => texts(turn))).toEqual([['three']]);
    expect((await store.history(10)).map((turn) => texts(turn))).toEqual([['three']]);
    await store.saveSummaries(old[2]?.seq ?? 0, [{ audience: null, audienceName: null, text: 'Later' }]);
    expect((await store.summaries()).map(({ text }) => text).sort()).toEqual(['Later', 'Secretly']);
  });

  it.each(OTHERS)('are not those of %s', async (_case, other) => {
    await play('one', 'x');
    const theirs = gameStore(connection.db, other);
    await theirs.saveSummaries(1_000_000, [{ audience: null, audienceName: null, text: 'So far' }]);
    expect(await store.summaries()).toEqual([]);
    expect(await store.history(10)).toHaveLength(1);
    expect(await store.unsummarised(10)).toHaveLength(1);
  });
});

it('answers a request for a recap in a turn of its own, which is no part of the story', async () => {
  await store.addMessage(said('one'));
  await store.addMessage(said('recap', { recap: true }));
  await store.addMessage(said('two'));
  const seen = [];
  for (let turn = await store.openTurn(); turn; turn = await store.openTurn()) {
    seen.push([turn.kind, texts(turn)]);
    await store.saveNarration(turn.id, 'x');
    await store.finishTurn(turn.id);
  }
  expect(seen).toEqual([['play', ['one', 'two']], ['recap', ['recap']]]);
  expect(await store.history(10)).toHaveLength(1);
  expect(await store.unsummarised(10)).toHaveLength(1);
});

let actions = 0;
const did = (changes: Partial<DoneAction> = {}, cards?: string[]): DoneAction => ({
  actionId: `a${String(++actions).padStart(15, '0')}`, authorId: ANN, authorName: 'Ann', fromGm: false, creatureId: 'actor00000000001', creatureName: 'Tordek', private: false, fight: null,
  action: { kind: 'use', item: 'Longsword', activity: 'attack', spellLevel: null, targets: [], ...(cards && { cards }) }, ...changes,
});
const moved = { action: { kind: 'move', from: { col: 0, row: 0 }, to: { col: 1, row: 0 }, feet: 5 } } as const;
const later = async () => void (await connection.db.execute(sql`update player_actions set created_at = created_at - interval '1 minute'`));
const SETTLE = { settleMs: 8_000 };

/** A fight between Tordek and a goblin, at the turn of one of them. */
const fight = (whose: 'Tordek' | 'Goblin', round = 1, canAct = true): Fight => {
  const order = [
    { combatant: 'combatant0000001', creature: 'actor00000000001', name: 'Tordek', kind: 'player' as const, initiative: 15, canAct, defeated: false },
    { combatant: 'combatant0000002', creature: 'scene00000000001.token00000000001', name: 'Goblin', kind: 'other' as const, initiative: 9, canAct: true, defeated: false },
  ];
  return { id: 'fight00000000001', round, turn: order.find(({ name }) => name === whose)?.combatant ?? null, order };
};
const finish = async (id: string, changes?: { gaveUp: boolean }) => {
  await store.saveNarration(id, 'x', changes);
  await store.finishTurn(id);
};

describe('what players did in Foundry', () => {
  it('is kept once, and told to the next turn', async () => {
    const action = did();
    await store.addAction(action);
    await store.addAction(action);
    expect(await store.openTurn()).toBeNull();
    await store.addMessage(said('I attack'));
    const turn = await open();
    expect(turn.actions).toEqual([action]);
    await finish(turn.id);
    expect((await store.history(5))[0]?.actions).toEqual([action]);
  });

  it('that comes in during a turn can be taken up by it', async () => {
    await store.addMessage(said('I attack'));
    const { id } = await open();
    expect(await store.takeActions(id)).toEqual([]);
    await store.addAction(did(moved));
    expect(await store.takeActions(id)).toMatchObject([moved]);
    expect(await store.takeActions(id)).toHaveLength(1);
  });

  it('is claimed one by one, and the rest is left for the next turn', async () => {
    const [one, two] = [did(), did()];
    await store.addMessage(said('I attack'));
    const { id } = await open();
    await store.addAction(one);
    await store.addAction(two);
    expect(await store.actionsFor(id)).toEqual({ own: [one, two], elsewhere: [] });
    expect(await store.takeActions(id, [one.actionId])).toEqual([one]);
    expect(await store.takeActions(id, [])).toEqual([one]);
    await finish(id);
    await later();
    expect((await store.openTurn({ fight: fight('Tordek'), ...SETTLE }))?.actions).toEqual([two]);
  });

  it('in the open is shown to a private turn, which cannot claim it, and what others did in private is not', async () => {
    const [open_, mine, bobs] = [did(), did({ private: true }), did({ private: true, authorId: BOB })];
    await store.addMessage(said('Psst', { private: true }));
    const { id } = await open();
    for (const action of [open_, mine, bobs]) await store.addAction(action);
    expect(await store.actionsFor(id)).toEqual({ own: [mine], elsewhere: [open_] });
    expect(await store.takeActions(id, [open_.actionId, bobs.actionId])).toEqual([]);
  });

  it('is known for the round of the fight, with what the DM did in it', async () => {
    const key = fightKey(fight('Tordek'));
    await store.addMessage(said('I attack', { private: true }));
    const first = await store.openTurn({ fight: fight('Tordek') });
    await store.runStep(first?.id ?? '', { key: 'k', name: 'use_item', input: { a: 1 } }, () => Promise.resolve('hit'));
    await finish(first?.id ?? '');
    const swing = did({ fight: key });
    await store.addAction(swing);
    await later();
    const second = await store.openTurn({ fight: fight('Goblin'), ...SETTLE });
    const id = second?.id ?? '';
    // Its own part is not settled yet.
    expect(await store.settledInRound(id, [key])).toEqual({ steps: [{ key: 'k', name: 'use_item', input: { a: 1 }, result: 'hit', private: true }], actions: [] });
    await finish(id);
    await store.addMessage(said('And now?'));
    const { id: third } = await open();
    expect((await store.settledInRound(third, [fightKey(fight('Goblin'))])).actions).toEqual([swing]);
    expect(await store.settledInRound(third, [fightKey(fight('Goblin', 2)), null])).toEqual({ steps: [], actions: [] });
  });

  it('comes turn by turn, with what the DM did in each, for this round and the one before', async () => {
    const swing = did({ fight: fightKey(fight('Tordek')) });
    await store.addAction(swing);
    await later();
    const first = (await store.openTurn({ fight: fight('Tordek'), ...SETTLE }))?.id ?? '';
    const step = { key: 'k', name: 'apply_damage', input: { a: 1 } };
    await store.runStep(first, step, () => Promise.resolve('hit'));
    await finish(first);
    await store.addMessage(said('And now?'));
    const now = (await store.openTurn({ fight: fight('Tordek', 2) }))?.id ?? '';
    await store.runStep(now, { ...step, key: 'l' }, () => Promise.resolve('again'));
    const present = { actions: [], steps: [{ ...step, key: 'l', result: 'again' }] };
    const past = { actions: [swing], steps: [{ ...step, result: 'hit' }] };
    expect(await store.exchanges(now, [fightKey(fight('Tordek', 2))])).toEqual([past, present]);
    expect(await store.exchanges(now, [fightKey(fight('Tordek', 3)), null])).toEqual([present]);
    expect(await gameStore(connection.db, { ...GAME, worldId: 'other' }).exchanges(now, [fightKey(fight('Tordek', 2))])).toEqual([{ actions: [], steps: [] }]);
  });

  it('is told in a private turn only if that player did it in private', async () => {
    await store.addAction(did());
    await store.addAction(did({ private: true }));
    await store.addAction(did({ private: true, authorId: BOB }));
    await store.addMessage(said('Psst', { private: true }));
    const turn = await open();
    expect(turn.actions).toMatchObject([{ private: true, authorId: ANN }]);
    await finish(turn.id);
    await store.addMessage(said('Hello'));
    expect((await open()).actions).toHaveLength(2);
  });

  it('during a fight is answered once the player is done for a while', async () => {
    const now = { fight: fight('Tordek'), ...SETTLE };
    await store.addAction(did());
    expect(await store.openTurn(now)).toBeNull();
    expect(await store.settlesIn(8_000)).toBeGreaterThan(0);
    await later();
    expect(await store.settlesIn(8_000)).toBe(0);
    expect(await store.openTurn({ ...SETTLE, fight: null })).toBeNull();
    expect(await store.openTurn(now)).toMatchObject({ messages: [], actions: [{}], continues: false, fight: fightKey(fight('Tordek')) });
  });

  it('is not answered if it was only a move', async () => {
    await store.addAction(did(moved));
    await later();
    expect(await store.openTurn({ fight: fight('Tordek'), ...SETTLE })).toBeNull();
    expect(await store.settlesIn(8_000)).toBeNull();
  });

  it.each(OTHERS)('belongs to each game apart: %s', async (_case, other) => {
    await store.addAction(did());
    const theirs = gameStore(connection.db, other);
    await theirs.addMessage(said('Hello'));
    expect((await open(theirs)).actions).toEqual([]);
  });
});

describe('going on with a fight', () => {
  const next = (state: Fight) => store.openTurn({ fight: state, ...SETTLE });

  it('happens on the turn of one the DM plays, and not on that of a player', async () => {
    expect(await next(fight('Tordek'))).toBeNull();
    const turn = await next(fight('Goblin'));
    expect(turn).toMatchObject({ messages: [], continues: true, fight: fightKey(fight('Goblin')), privateTo: null });
    await finish(turn?.id ?? '');
    expect(await next(fight('Tordek', 2))).toBeNull();
  });

  it('happens for a player who cannot do anything', async () => {
    expect(await next(fight('Tordek', 1, false))).toMatchObject({ continues: true });
  });

  it('lets messages go first', async () => {
    await store.addMessage(said('Wait!'));
    expect(await next(fight('Goblin'))).toMatchObject({ continues: false, messages: [{ text: 'Wait!' }], fight: fightKey(fight('Goblin')) });
  });

  it('stops when the DM waits for a player, until that player has written', async () => {
    const turn = await next(fight('Goblin'));
    await store.runStep(turn?.id ?? '', { key: 'k', name: 'pause_fight', input: {} }, async ({ pauseFight }) => (await pauseFight(), 'ok'));
    await finish(turn?.id ?? '');
    expect(await next(fight('Goblin'))).toBeNull();
    await play('Go on', 'x');
    expect(await next(fight('Goblin'))).toMatchObject({ continues: true });
  });

  it('stops after a turn that failed', async () => {
    const turn = await next(fight('Goblin'));
    await finish(turn?.id ?? '', { gaveUp: true });
    expect(await next(fight('Goblin', 2))).toBeNull();
  });

  it('stops when nothing moves on, and does not run for ever', async () => {
    for (let i = 0; i < 2; i++) await finish((await next(fight('Goblin')))?.id ?? '');
    expect(await next(fight('Goblin'))).toBeNull();
    for (let round = 2; round <= 39; round++) await finish((await next(fight('Goblin', round)))?.id ?? '');
    expect(await next(fight('Goblin', 100))).toBeNull();
    await play('Go on', 'x');
    expect(await next(fight('Goblin', 100))).not.toBeNull();
  });
});

describe('a drawn map', () => {
  const spec = dungeonSchema.parse({ rooms: [{ key: 'hall', size: 'medium' }], links: [], entrance: 'hall' });
  const map = { spec, seed: 'a seed', layout: layOut(spec, 'a seed') };

  it('is kept with a name that says nothing, for its game alone', async () => {
    await store.addMessage(said('A cellar'));
    const { id } = await open();
    const name = (await store.runStep(id, { key: 'k', name: 'create_map', input: spec }, (changes) => changes.addDrawnMap(map))) as string;
    expect(name).toMatch(/^[a-f0-9]{32}$/);
    expect(await store.drawnMaps()).toEqual([{ name, ...map }]);
    for (const [, other] of OTHERS) expect(await gameStore(connection.db, other).drawnMaps()).toEqual([]);
  });
});

describe('the copy of a map', () => {
  const HASH = 'a'.repeat(64);

  it('has a random name that says nothing, and keeps it', async () => {
    const name = await store.mapFile(HASH, 'png');
    expect(name).toMatch(/^[a-f0-9]{32}\.png$/);
    expect(await gameStore(connection.db, GAME).mapFile(HASH, 'png')).toBe(name);
    expect(await store.mapFile('b'.repeat(64), 'webp')).not.toBe(name);
    expect(await rows('map_files')).toBe(2);
  });

  it.each(OTHERS)('has another name in %s', async (_case, other) => {
    expect(await gameStore(connection.db, other).mapFile(HASH, 'png')).not.toBe(await store.mapFile(HASH, 'png'));
  });
});
