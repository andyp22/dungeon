import { type ChatEvent, type Command, type CommandResult, LIMITS } from '@dungeon/shared';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModuleClient } from '../src/bridge/server';
import { migrateDatabase } from '../src/db/migrate';
import { type GameStore, gameStore } from '../src/db/store';
import { GAVE_UP, LOST, createDungeonMaster } from '../src/dm/dungeon-master';
import { type FakeStep, createFakeProvider } from '../src/dm/providers/fake';
import type { DmProvider } from '../src/dm/providers/types';
import { openEmptyTestDatabase } from './database';

const DM = 'dmUser0000000001';
const GAME = { worldId: 'my-world', userId: DM };
const ANN = 'player0000000001';
const BOB = 'player0000000002';
const TIMING = { turnMs: 5_000, retryMs: 5, maxRetryMs: 20, graceMs: 50 };

let count = 0;
const chat = (content: string, changes: Partial<ChatEvent> = {}): ChatEvent => ({
  type: 'chat',
  messageId: `m${String(++count).padStart(15, '0')}`,
  author: { userId: ANN, name: 'Ann', isGm: false },
  speaker: { alias: 'Tordek', actor: { id: 'actor00000000001', ownedByAuthor: true } },
  content,
  whisperTo: [],
  ...changes,
});
const whisper = (content: string, changes: Partial<ChatEvent> = {}) => chat(content, { whisperTo: [DM], ...changes });
const bob = { author: { userId: BOB, name: 'Bob', isGm: false } };

/** Stands in for the bridge and the module, which answers a repeated id without posting again. */
function fakeTable() {
  const posts: { game: ModuleClient; id: string; text: string; to: string[] | undefined }[] = [];
  const execute = vi.fn((command: Command, game: ModuleClient): Promise<CommandResult> => {
    const { id, args } = command;
    if (!posts.some((post) => post.id === id)) posts.push({ game, id, text: args.text, to: args.to });
    return Promise.resolve({ type: 'command-result', id, ok: true, data: { messageId: 'posted0000000001' } });
  });
  const refuse = (code: 'rejected' | 'failed') => (command: Command) =>
    Promise.resolve({ type: 'command-result' as const, id: command.id, ok: false as const, error: { code, message: 'no' } });
  return { posts, execute, refuse, said: () => posts.map(({ text, to }) => (to ? [text, to] : [text])) };
}

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
let table: ReturnType<typeof fakeTable>;
const log = vi.fn<(line: string) => void>();
let running: ReturnType<typeof createDungeonMaster>[] = [];

beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());
beforeEach(async () => {
  await connection.db.execute(sql`truncate turns, player_messages, tool_calls, gm_notes, token_usage`);
  table = fakeTable();
  log.mockClear();
});
afterEach(async () => {
  await Promise.all(running.map((dm) => dm.stop()));
  running = [];
});

/** Starts the service's DM, as after a restart when one ran before. */
function start(
  script: FakeStep[][] | DmProvider = [],
  { storeFor = (game: ModuleClient) => gameStore(connection.db, game), timing = {} }: { storeFor?: (game: ModuleClient) => GameStore; timing?: Partial<typeof TIMING> } = {},
) {
  const provider = Array.isArray(script) ? createFakeProvider(script) : script;
  const dm = createDungeonMaster({ storeFor, provider, model: 'some-model', execute: table.execute, log, timing: { ...TIMING, ...timing } });
  running.push(dm);
  return { dm, requests: 'requests' in provider ? (provider as ReturnType<typeof createFakeProvider>).requests : [] };
}
const posted = (n: number) => vi.waitFor(() => expect(table.posts).toHaveLength(n), { timeout: 5_000 });
const quiet = () => new Promise((resolve) => setTimeout(resolve, 150));
const finished = async () =>
  Number((await connection.db.execute(sql`select count(*) as n from turns where finished_at is not null`))[0]?.n);

describe('chat', () => {
  it('is answered in public, once', async () => {
    const { dm, requests } = start([[{ text: 'The door creaks.' }]]);
    const event = chat('<p>I open the <b>door</b></p>');
    await dm.receive(event, GAME);
    await posted(1);
    await dm.receive(event, GAME);
    await quiet();
    expect(table.said()).toEqual([['The door creaks.']]);
    expect(table.posts[0]?.game).toEqual(GAME);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.context).toContain('{"from":"Ann","character":"Tordek","said":"I open the door"}');
    expect(requests[0]?.model).toBe('some-model');
  });

  it('is stored before it is confirmed, and answered after that', async () => {
    const { dm } = start([[{ stall: true }]]);
    await dm.receive(chat('Hello'), GAME);
    expect((await connection.db.execute(sql`select text from player_messages`))[0]).toEqual({ text: 'Hello' });
  });

  it('that cannot be stored is not confirmed, and the error quotes nothing of it', async () => {
    const { dm } = start();
    await connection.db.execute(sql`alter table player_messages rename to gone`);
    const failure = await dm.receive(whisper('my secret'), GAME).then(() => null, (error: unknown) => error);
    await connection.db.execute(sql`alter table gone rename to player_messages`);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).not.toContain('my secret');
  });

  it('without any text is let go', async () => {
    const { dm, requests } = start();
    await dm.receive(chat('<img src="x">'), GAME);
    await quiet();
    expect(requests).toEqual([]);
  });

  it('of a Game Master other than the DM is answered too, and marked as such', async () => {
    const { dm, requests } = start();
    await dm.receive(chat('Skip the inn', { author: { userId: BOB, name: 'Sam', isGm: true } }), GAME);
    await posted(1);
    expect(requests[0]?.context).toContain('"gameMaster":true');
  });

  it('does not take the name of an actor the author does not own', async () => {
    const { dm, requests } = start();
    await dm.receive(chat('Kneel', { speaker: { alias: 'The King', actor: { id: 'actor00000000001', ownedByAuthor: false } } }), GAME);
    await posted(1);
    expect(requests[0]?.context).not.toContain('The King');
  });

  it('that comes during a turn waits, and the next turn answers all of it', async () => {
    let finish = () => {};
    const contexts: string[] = [];
    const { dm } = start({
      name: 'fake',
      run: async ({ context }) => {
        contexts.push(context);
        if (contexts.length === 1) await new Promise<void>((resolve) => (finish = resolve));
        return `reply ${contexts.length}`;
      },
    });
    await dm.receive(chat('one'), GAME);
    await vi.waitFor(() => expect(contexts).toHaveLength(1));
    await dm.receive(chat('two'), GAME);
    await dm.receive(chat('three', bob), GAME);
    await quiet();
    expect(contexts).toHaveLength(1);
    finish();
    await posted(2);
    await quiet();
    expect(contexts).toHaveLength(2);
    expect(contexts[1]?.split('## To answer now')[1]).toMatch(/two.*\n.*three/);
    expect(contexts[1]).toContain('{"dm":"reply 1"}');
  });

  it('keeps its order when it comes all at once', async () => {
    const { dm } = start([[{ stall: true }]]);
    await Promise.all(Array.from({ length: 15 }, (_, i) => dm.receive(chat(`${i}`), GAME)));
    const rows = await connection.db.execute(sql`select text from player_messages order by seq`);
    expect(rows.map(({ text }) => text)).toEqual(Array.from({ length: 15 }, (_, i) => `${i}`));
  });
});

describe('a private note', () => {
  it('is answered by a whisper to its author only', async () => {
    const { dm, requests } = start([[{ text: 'It is cursed.' }]]);
    await dm.receive(whisper('I pocket the ring', { whisperTo: [DM, BOB] }), GAME);
    await posted(1);
    expect(table.said()).toEqual([['It is cursed.', [ANN]]]);
    expect(requests[0]?.context).toMatch(/Only "Ann" reads your reply/);
  });

  it('is never answered together with public chat or with the note of another', async () => {
    const { dm, requests } = start([[{ text: 'first' }]]);
    await dm.receive(chat('hello'), GAME);
    await Promise.all([dm.receive(whisper('ann secret'), GAME), dm.receive(whisper('bob secret', bob), GAME), dm.receive(chat('bye'), GAME)]);
    await vi.waitFor(async () => expect(await finished()).toBeGreaterThanOrEqual(3));
    await quiet();
    for (const { context } of requests) {
      const now = context.split('## To answer now')[1] ?? '';
      const kinds = [/hello|bye/, /ann secret/, /bob secret/].filter((kind) => kind.test(now));
      expect(kinds).toHaveLength(1);
    }
    expect(table.posts.filter(({ to }) => to?.join() === ANN)).toHaveLength(1);
    expect(table.posts.filter(({ to }) => to?.join() === BOB)).toHaveLength(1);
  });

  it('is not written to the log', async () => {
    const { dm } = start([[{ fail: 'overloaded' }], [{ text: 'my answer' }]]);
    await dm.receive(whisper('my secret'), GAME);
    await posted(1);
    expect(log.mock.calls.join()).toContain('overloaded');
    expect(log.mock.calls.join()).not.toMatch(/my secret|my answer/);
  });

  it('that gets no answer is told so in private', async () => {
    const { dm } = start([[{ fail: 'x' }], [{ fail: 'x' }], [{ fail: 'x' }]]);
    await dm.receive(whisper('psst'), GAME);
    await posted(1);
    expect(table.said()).toEqual([[GAVE_UP, [ANN]]]);
  });
});

describe('a turn that fails', () => {
  it('is tried again, and what it had done is not done twice', async () => {
    const note = { tool: 'add_gm_note', input: { text: 'The butler did it' } };
    const { dm, requests } = start([[note, { fail: 'overloaded' }], [note, { text: 'A scream.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['A scream.']]);
    expect(await gameStore(connection.db, GAME).notes(10)).toEqual(['The butler did it']);
    expect(requests[1]?.context).toMatch(/Already done in this turn/);
  });

  it('three times is given up with a short message, and the next one is answered', async () => {
    const { dm, requests } = start([[{ fail: 'x' }], [{ fail: 'x' }], [{ fail: 'x' }], [{ text: 'Here.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([[GAVE_UP]]);
    expect(requests).toHaveLength(3);
    await dm.receive(chat('Hello?'), GAME);
    await posted(2);
    expect(table.posts[1]?.text).toBe('Here.');
    expect(requests[3]?.context).toContain('{"dm":null}');
    expect(requests[3]?.context).not.toContain(GAVE_UP);
  });

  it('includes one that says nothing', async () => {
    const { dm } = start([[{ text: '  ' }], [{ text: 'Yes.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
  });

  it('includes one that takes too long, even when the model does not listen', async () => {
    let runs = 0;
    const deaf: DmProvider = { name: 'fake', run: () => (++runs === 1 ? new Promise(() => {}) : Promise.resolve('Yes.')) };
    const { dm } = start(deaf, { timing: { turnMs: 50 } });
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
    expect(log.mock.calls.join()).toMatch(/took longer/);
  });

  it('has its tokens counted too', async () => {
    const { dm } = start([[{ fail: 'x' }], [{ stall: true }], [{ text: 'Yes.' }]], { timing: { turnMs: 200 } });
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    const rows = await connection.db.execute(sql`select provider, model from token_usage`);
    expect([...rows]).toEqual(Array(3).fill({ provider: 'fake', model: 'some-model' }));
  });
});

describe('posting', () => {
  it('cuts a reply to what a command may hold, and stores the same', async () => {
    const { dm } = start([[{ text: '🐉'.repeat(LIMITS.content) }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    const text = table.posts[0]?.text ?? '';
    expect(text.length).toBeLessThanOrEqual(LIMITS.content);
    expect(text.isWellFormed()).toBe(true);
  });

  it('is tried again with the same id and text until Foundry answers, without asking the model again', async () => {
    table.execute.mockRejectedValueOnce(new Error('No answer in time')).mockImplementationOnce(table.refuse('rejected'));
    const { dm, requests } = start([[{ text: 'Once.' }], [{ text: 'Twice.' }]]);
    await dm.receive(chat('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([['Once.']]);
    expect(new Set(table.execute.mock.calls.map(([{ id }]) => id)).size).toBe(1);
    expect(table.execute).toHaveBeenCalledTimes(3);
    expect(requests).toHaveLength(1);
  });

  it('that broke half way is not repeated, but the player is told', async () => {
    table.execute.mockImplementationOnce(table.refuse('failed'));
    const { dm } = start([[{ text: 'Perhaps.' }]]);
    await dm.receive(whisper('Hello'), GAME);
    await posted(1);
    expect(table.said()).toEqual([[LOST, [ANN]]]);
    await vi.waitFor(async () => expect(await finished()).toBe(1));
  });
});

describe('after a restart', () => {
  it('a message that was only stored is answered once the module connects', async () => {
    await gameStore(connection.db, GAME).addMessage({
      messageId: 'm', authorId: ANN, authorName: 'Ann', character: null, fromGm: false, private: false, text: 'Anyone?',
    });
    const { dm } = start([[{ text: 'Yes.' }]]);
    await quiet();
    expect(table.posts).toEqual([]);
    dm.wake(GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
  });

  it('a turn cut off by the stop is played again, and the stop does not count as a failure', async () => {
    for (let i = 0; i < 4; i++) {
      const { dm, requests } = start([[{ stall: true }]]);
      if (i === 0) await dm.receive(chat('Hello'), GAME);
      dm.wake(GAME);
      await vi.waitFor(() => expect(requests).toHaveLength(1));
      await dm.stop();
    }
    start([[{ text: 'Yes.' }]]).dm.wake(GAME);
    await posted(1);
    expect(table.said()).toEqual([['Yes.']]);
  });

  it('a stored reply is posted under the same id, and never written again', async () => {
    // The first service posts, but never hears so.
    table.execute.mockImplementationOnce(async (command, game) => {
      await table.execute(command, game);
      return new Promise(() => {});
    });
    const first = start([[{ text: 'Once.' }]]);
    await first.dm.receive(chat('Hello'), GAME);
    await posted(1);
    await first.dm.stop();
    expect(await finished()).toBe(0);

    const second = start([[{ text: 'Twice.' }]]);
    second.dm.wake(GAME);
    await vi.waitFor(async () => expect(await finished()).toBe(1));
    expect(second.requests).toEqual([]);
    expect(table.said()).toEqual([['Once.']]);
  });

  it('that a crash cut off three times is given up', async () => {
    const store = gameStore(connection.db, GAME);
    await store.addMessage({ messageId: 'm', authorId: ANN, authorName: 'Ann', character: null, fromGm: false, private: false, text: 'x' });
    const turn = await store.openTurn();
    for (let i = 0; i < 3; i++) await store.startAttempt(turn?.id ?? '');
    const { dm, requests } = start();
    dm.wake(GAME);
    await posted(1);
    expect(table.said()).toEqual([[GAVE_UP]]);
    expect(requests).toEqual([]);
  });
});

it('keeps games apart, and one does not hold up another', async () => {
  const other = { ...GAME, worldId: 'other-world' };
  const contexts: string[] = [];
  const { dm } = start({
    name: 'fake',
    run: ({ context, signal }) => {
      contexts.push(context);
      return context.includes('mine') ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('off')))) : Promise.resolve('Yes.');
    },
  });
  await dm.receive(chat('mine'), GAME);
  await dm.receive(chat('theirs'), other);
  await posted(1);
  expect(table.posts[0]?.game).toEqual(other);
  expect(contexts.find((context) => context.includes('theirs'))).not.toContain('mine');
});

it('goes on when the database was away, without playing the turn again', async () => {
  const storeFor = (game: ModuleClient) => {
    const store = gameStore(connection.db, game);
    const flaky = <Args extends unknown[], Result>(work: (...args: Args) => Promise<Result>) => {
      let failures = 2;
      return (...args: Args) => (failures-- > 0 ? Promise.reject(new Error('database down')) : work(...args));
    };
    return { ...store, openTurn: flaky(store.openTurn), saveNarration: flaky(store.saveNarration), finishTurn: flaky(store.finishTurn) };
  };
  const { dm, requests } = start([[{ text: 'Yes.' }]], { storeFor });
  await dm.receive(chat('Hello'), GAME);
  await posted(1);
  await vi.waitFor(async () => expect(await finished()).toBe(1));
  expect(requests).toHaveLength(1);
  expect(log.mock.calls.join()).toContain('database down');
});

it('stops at once, even while it waits for Foundry', async () => {
  table.execute.mockReturnValue(new Promise(() => {}));
  const { dm } = start([[{ text: 'Yes.' }]]);
  await dm.receive(chat('Hello'), GAME);
  await vi.waitFor(() => expect(table.execute).toHaveBeenCalled());
  const started = Date.now();
  await dm.stop();
  expect(Date.now() - started).toBeLessThan(500);
});
