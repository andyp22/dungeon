import { type ActionEvent, CLOSE_REPLACED, type Fight, type ModuleMessage, PROTOCOL_VERSION, type ServiceMessage, parseModuleMessage } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RETRY_MS, SILENCE_MS, startBridge } from './bridge';
import type { ChatLogEntry } from './chat';
import { fakeFoundry, memoryStore } from './fakes';

const TOKEN = 'not-a-real-token-0123456789abcdef';
const URL = 'ws://127.0.0.1:3100';

/** The service's end of a connection. */
class FakeSocket extends EventTarget {
  sent: ModuleMessage[] = [];
  closed = false;
  send(raw: string) {
    if (this.closed) throw new Error('sent on a closed socket');
    const parsed = parseModuleMessage(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    this.sent.push(parsed.message);
  }
  close(code = 1000) {
    if (this.closed) return;
    this.closed = true;
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }
  open() {
    this.dispatchEvent(new Event('open'));
  }
  async receive(message: ServiceMessage | string) {
    const data = typeof message === 'string' ? message : JSON.stringify(message);
    this.dispatchEvent(Object.assign(new Event('message'), { data }));
    await vi.advanceTimersByTimeAsync(0);
  }
  async welcome() {
    this.open();
    await this.receive({ type: 'welcome', protocol: PROTOCOL_VERSION });
  }
  chats = () => this.sent.filter((message) => message.type === 'chat').map((message) => message.messageId);
}

const typed = (id: string): ChatLogEntry => ({
  id: id.padEnd(16, '0'),
  author: { id: 'player0000000001', name: 'Ann', isGM: false },
  alias: 'Tordek',
  actorId: null,
  actorOwnedByAuthor: false,
  content: id,
  whisper: [],
  typed: true,
  answers: null,
  rolls: [],
  action: null,
});

let foundry: ReturnType<typeof fakeFoundry>;
let store: ReturnType<typeof memoryStore>;
let sockets: FakeSocket[];
let bridge: Awaited<ReturnType<typeof startBridge>>;
const log = { info: vi.fn(), error: vi.fn() };
const start = () =>
  startBridge({
    url: URL,
    token: TOKEN,
    foundry,
    store,
    log,
    openSocket: (url) => {
      expect(url).toBe(URL);
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
const latest = () => {
  const socket = sockets.at(-1);
  if (!socket) throw new Error('no connection');
  return socket;
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  foundry = fakeFoundry();
  store = memoryStore();
  sockets = [];
  bridge = await start();
});
afterEach(() => vi.useRealTimers());

describe('connecting', () => {
  it('introduces itself and says nothing else before the welcome', () => {
    foundry.log.push(typed('hello'));
    latest().open();
    bridge.chatChanged();
    expect(latest().sent).toEqual([
      {
        type: 'hello',
        protocol: PROTOCOL_VERSION,
        token: TOKEN,
        worldId: 'test-world',
        userId: 'dmUser0000000001',
        versions: foundry.versions,
      },
    ]);
  });

  it('runs no command before the welcome', async () => {
    latest().open();
    await latest().receive({ type: 'command', id: 'c1', name: 'post_chat', args: { text: 'x' } });
    expect(foundry.posted).toEqual([]);
  });

  it('tries again when the service is away, more and more slowly', async () => {
    const waits: number[] = [];
    for (let attempt = 0; attempt < 8; attempt++) {
      const count = sockets.length;
      const from = Date.now();
      latest().close(1006);
      while (sockets.length === count) await vi.advanceTimersToNextTimerAsync();
      waits.push(Date.now() - from);
    }
    expect(waits.slice(0, 3)).toEqual([1000, 2000, 4000]);
    expect(waits.at(-1)).toBe(MAX_RETRY_MS);
  });

  it('starts from the short wait again after a welcome', async () => {
    for (let i = 0; i < 5; i++) {
      latest().close(1006);
      await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
    }
    await latest().welcome();
    const count = sockets.length;
    latest().close(1006);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sockets).toHaveLength(count + 1);
  });

  it.each([
    ['is refused', (socket: FakeSocket) => socket.receive({ type: 'refused', protocol: 1, reason: 'bad-token' })],
    ['is replaced by a newer DM client', (socket: FakeSocket) => Promise.resolve(socket.close(CLOSE_REPLACED))],
  ])('gives up when it %s, and says so', async (_case, end) => {
    latest().open();
    await end(latest());
    latest().close();
    await vi.advanceTimersByTimeAsync(MAX_RETRY_MS * 10);
    expect(sockets).toHaveLength(1);
    expect(log.error).toHaveBeenCalled();
  });

  it('drops a connection the service has gone silent on', async () => {
    await latest().welcome();
    await vi.advanceTimersByTimeAsync(SILENCE_MS - 1);
    await latest().receive({ type: 'ping', seq: 1 });
    await vi.advanceTimersByTimeAsync(SILENCE_MS - 1);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sockets[0]?.closed).toBe(true);
    expect(sockets).toHaveLength(2);
  });
});

describe('once welcome', () => {
  beforeEach(() => latest().welcome());

  it('answers a ping, and says when Foundry is away', async () => {
    await latest().receive({ type: 'ping', seq: 7 });
    foundry.online = false;
    await latest().receive({ type: 'ping', seq: 8 });
    expect(latest().sent.filter(({ type }) => type === 'pong')).toEqual([
      { type: 'pong', seq: 7, foundryConnected: true },
      { type: 'pong', seq: 8, foundryConnected: false },
    ]);
  });

  it('runs a command and returns the result', async () => {
    await latest().receive({ type: 'command', id: 'c1', name: 'post_chat', args: { text: 'Welcome' } });
    expect(foundry.posted).toEqual(['Welcome']);
    expect(latest().sent.at(-1)).toMatchObject({ type: 'command-result', id: 'c1', ok: true });
  });

  it('keeps a result that comes after the connection dropped, for the repeat', async () => {
    let finish: (id: string) => void = () => {};
    foundry.postChat.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const command = { type: 'command' as const, id: 'c1', name: 'post_chat', args: { text: 'x' } };
    await latest().receive(command);
    latest().close(1006);
    finish('posted0000000001');
    await vi.advanceTimersByTimeAsync(1000);
    await latest().welcome();
    await latest().receive(command);
    expect(latest().sent.at(-1)).toMatchObject({ id: 'c1', ok: true, data: { messageId: 'posted0000000001' } });
    expect(foundry.postChat).toHaveBeenCalledTimes(1);
  });

  it('ignores garbage', async () => {
    const { length } = latest().sent;
    await latest().receive('{');
    expect(latest().sent).toHaveLength(length);
    expect(log.error).toHaveBeenCalled();
  });
});

describe('player chat', () => {
  const confirm = (id: string) => latest().receive({ type: 'chat-received', messageId: id.padEnd(16, '0') });
  const say = (id: string) => {
    foundry.log.push(typed(id));
    bridge.chatChanged();
  };

  it('is forwarded once', async () => {
    await latest().welcome();
    say('one');
    say('two');
    expect(latest().chats()).toEqual([typed('one').id, typed('two').id]);
  });

  it('typed while the service was away is forwarded in order afterwards', async () => {
    say('one');
    latest().close(1006);
    say('two');
    await vi.advanceTimersByTimeAsync(1000);
    await latest().welcome();
    expect(latest().chats()).toEqual([typed('one').id, typed('two').id]);
  });

  it('is sent again on the next connection only if the service did not confirm it', async () => {
    await latest().welcome();
    say('one');
    say('two');
    await confirm('one');
    latest().close(1006);
    await vi.advanceTimersByTimeAsync(1000);
    await latest().welcome();
    expect(latest().chats()).toEqual([typed('two').id]);
  });

  it('typed while the browser of the DM was away is forwarded when it returns', async () => {
    foundry.log.push(typed('away'));
    await start();
    await latest().welcome();
    expect(latest().chats()).toEqual([typed('away').id]);
    await confirm('away');
    await start();
    await latest().welcome();
    expect(latest().chats()).toEqual([]);
  });

  it('from before the DM first came to the world is left alone', async () => {
    store = memoryStore();
    foundry.log.push(typed('old'));
    bridge = await start();
    await latest().welcome();
    expect(latest().chats()).toEqual([]);
  });
});

describe('a roll the DM asked for', () => {
  const rolled = (): ChatLogEntry => ({
    ...typed('roll'), typed: false, actorId: 'actor00000000001', actorOwnedByAuthor: true, answers: 'turn-1-1',
    rolls: [{ formula: '1d20', total: 7, dice: [{ faces: 20, results: [{ result: 7, active: true }] }] }],
  });
  const results = () => latest().sent.filter((message) => message.type === 'roll-result').map((message) => message.requestId);

  it('is passed on until the service has it, also after a restart of the browser', async () => {
    await latest().welcome();
    foundry.log.push(rolled());
    bridge.chatChanged();
    bridge.chatChanged();
    expect(results()).toEqual(['turn-1-1']);
    latest().close(1006);
    await start();
    await latest().welcome();
    expect(results()).toEqual(['turn-1-1']);
    await latest().receive({ type: 'chat-received', messageId: typed('roll').id });
    await start();
    await latest().welcome();
    expect(results()).toEqual([]);
  });
});

describe('what a player did in Foundry', () => {
  const action = (id: string): ActionEvent => ({
    type: 'action', messageId: id.padEnd(16, '0'), author: { userId: 'player0000000001', name: 'Ann', isGm: false }, creature: { id: 'actor00000000001', name: 'Tordek' }, private: false,
    action: { kind: 'move', from: { col: 0, row: 0 }, to: { col: 1, row: 0 }, feet: 5 },
  });
  const actions = () => latest().sent.filter((message) => message.type === 'action').map((message) => message.messageId);

  it('is passed on until the service has it, from the chat and from the map', async () => {
    await latest().welcome();
    foundry.log.push({ ...typed('use'), typed: false, action: action('use') });
    foundry.waiting.push(action('move'));
    bridge.chatChanged();
    bridge.chatChanged();
    expect(actions()).toEqual([action('use').messageId, action('move').messageId]);
    for (const id of ['use', 'move']) await latest().receive({ type: 'chat-received', messageId: id.padEnd(16, '0') });
    expect(foundry.actionReceived).toHaveBeenCalledWith(action('move').messageId);
    await start();
    await latest().welcome();
    expect(actions()).toEqual([]);
  });

  it('before the first run of this version is left alone', async () => {
    store = memoryStore();
    await store.handledMessages([]);
    foundry.log.push({ ...typed('old'), typed: false, action: action('old') });
    bridge = await start();
    await latest().welcome();
    expect(actions()).toEqual([]);
  });
});

describe('the quiet time', () => {
  const told = () => latest().sent.filter((message) => message.type === 'settings').map((message) => message.quietSeconds);

  it('is told on every connection, before the fight, and whenever it has changed', async () => {
    await latest().welcome();
    expect(told()).toEqual([8]);
    expect(latest().sent.map(({ type }) => type)).toEqual(['hello', 'settings', 'fight']);
    foundry.quietSeconds.mockReturnValue(30);
    bridge.chatChanged();
    bridge.chatChanged();
    expect(told()).toEqual([8, 30]);
    latest().close(1006);
    await vi.advanceTimersByTimeAsync(1000);
    await latest().welcome();
    expect(told()).toEqual([30]);
  });
});

describe('the companions', () => {
  const told = () => latest().sent.flatMap((message) => (message.type === 'settings' ? [message.companions] : []));

  it('are told on connecting and whenever they change', async () => {
    foundry.companions.mockReturnValue(['Mira']);
    await latest().welcome();
    bridge.chatChanged();
    foundry.companions.mockReturnValue([]);
    bridge.chatChanged();
    expect(told()).toEqual([['Mira'], []]);
  });
});

describe('the fight', () => {
  const fight = (round: number): Fight => ({ id: 'fight00000000001', round, turn: null, order: [] });
  const told = () => latest().sent.filter((message) => message.type === 'fight').map((message) => message.fight?.round ?? null);

  it('is told on every connection and whenever it has changed', async () => {
    await latest().welcome();
    expect(told()).toEqual([null]);
    foundry.fight.mockReturnValue(fight(1));
    bridge.chatChanged();
    bridge.chatChanged();
    foundry.fight.mockReturnValue(fight(2));
    bridge.chatChanged();
    expect(told()).toEqual([null, 1, 2]);
    latest().close(1006);
    await vi.advanceTimersByTimeAsync(1000);
    await latest().welcome();
    expect(told()).toEqual([2]);
  });
});
