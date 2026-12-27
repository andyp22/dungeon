import { PROTOCOL_VERSION } from '@dungeon/shared';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const DM = 'dmUser0000000001';
const TOKEN = 'not-a-real-token-0123456789abcdef';

type Hook = (...args: unknown[]) => unknown;
/** Foundry's globals, as far as the module uses them, with the shapes of 13.351. */
function stubFoundry({ isGM = true, bridge = { url: 'ws://127.0.0.1:3100', token: TOKEN } }: { isGM?: boolean; bridge?: object } = {}) {
  const hooks = new Map<string, Hook>();
  const sockets: { url: string; sent: string[]; emit: (type: string, data?: object) => void }[] = [];
  const reconnect: Hook[] = [];
  const register = vi.fn();
  const create = vi.fn<(data: object) => Promise<{ id: string } | undefined>>(() => Promise.resolve({ id: 'posted0000000001' }));
  const messages: object[] = [];
  const reload = vi.fn();
  class FakeWebSocket extends EventTarget {
    sent: string[] = [];
    constructor(public url: string) {
      super();
      sockets.push({ url, sent: this.sent, emit: (type, data) => this.dispatchEvent(Object.assign(new Event(type), data)) });
    }
    send(raw: string) {
      this.sent.push(raw);
    }
    close() {}
  }
  const on = (name: string, run: Hook) => hooks.set(name, run);
  const actor = { testUserPermission: (user: { id: string }, level: string) => user.id === 'player0000000001' && level === 'OWNER' };
  for (const [name, value] of Object.entries({
    Hooks: { on, once: on },
    WebSocket: FakeWebSocket,
    indexedDB: new IDBFactory(),
    location: { reload },
    CONFIG: { sounds: { notification: 'sounds/notify.wav' } },
    ChatMessage: { implementation: { create } },
    game: {
      version: '13.351',
      world: { id: 'my-world' },
      system: { version: '5.2.5' },
      modules: new Map([['claude-dungeon-master', { version: '0.1.0' }]]),
      user: { id: DM, name: 'Dungeon Master', isGM },
      settings: { register, get: () => bridge },
      socket: { connected: true, io: { on: (name: string, run: Hook) => name === 'reconnect' && reconnect.push(run) } },
      messages,
      actors: new Map([['actor00000000001', actor]]),
    },
  })) {
    vi.stubGlobal(name, value);
  }
  return { hooks, sockets, reconnect, register, create, messages, reload };
}

const parsed = (sent: string[]) => sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);

async function start(options?: Parameters<typeof stubFoundry>[0]) {
  const foundry = stubFoundry(options);
  await import('./index');
  foundry.hooks.get('init')?.();
  await foundry.hooks.get('ready')?.();
  return foundry;
}

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('keeps the token in a setting that never leaves the browser', async () => {
  const { register } = await start();
  expect(register).toHaveBeenCalledWith(
    'claude-dungeon-master',
    'bridge',
    expect.objectContaining({ scope: 'client', config: false }),
  );
});

it.each([
  ['a player', { isGM: false }],
  ['a GM without the token', { bridge: {} }],
])('does not connect for %s', async (_case, options) => {
  expect((await start(options)).sockets).toEqual([]);
});

it('connects the DM, relays chat and posts as the DM', async () => {
  const { hooks, sockets, messages, create } = await start();
  const socket = sockets[0];
  if (!socket) throw new Error('not connected');
  socket.emit('open');
  expect(parsed(socket.sent)).toEqual([
    expect.objectContaining({
      type: 'hello',
      token: TOKEN,
      worldId: 'my-world',
      userId: DM,
      versions: { foundry: '13.351', system: '5.2.5', module: '0.1.0' },
    }),
  ]);

  socket.emit('message', { data: JSON.stringify({ type: 'welcome', protocol: PROTOCOL_VERSION }) });
  messages.push({
    id: 'message000000001',
    author: { id: 'player0000000001', name: 'Ann', isGM: false },
    alias: 'Tordek',
    speaker: { actor: 'actor00000000001' },
    content: 'I open the door',
    whisper: [DM],
    type: 'base',
    style: 0,
    rolls: [],
    sound: 'sounds/notify.wav',
  });
  hooks.get('createChatMessage')?.();
  expect(parsed(socket.sent)[1]).toEqual({
    type: 'chat',
    messageId: 'message000000001',
    author: { userId: 'player0000000001', name: 'Ann', isGm: false },
    speaker: { alias: 'Tordek', actor: { id: 'actor00000000001', ownedByAuthor: true } },
    content: 'I open the door',
    whisperTo: [DM],
  });

  const post = (id: string) =>
    socket.emit('message', { data: JSON.stringify({ type: 'command', id, name: 'post_chat', args: { text: '<Hi>' } }) });
  post('c1');
  await vi.waitFor(() => expect(parsed(socket.sent)[2]).toMatchObject({ ok: true, data: { messageId: 'posted0000000001' } }));
  expect(create).toHaveBeenCalledWith({ content: '&lt;Hi&gt;', speaker: { alias: 'Dungeon Master' }, whisper: [] });

  socket.emit('message', {
    data: JSON.stringify({ type: 'command', id: 'private', name: 'post_chat', args: { text: 'Psst', to: ['player0000000001'] } }),
  });
  await vi.waitFor(() => expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ whisper: ['player0000000001'] })));
  await vi.waitFor(() => expect(parsed(socket.sent)).toHaveLength(4));

  // Another module may cancel the creation; Foundry then gives nothing.
  create.mockResolvedValueOnce(undefined);
  post('c2');
  await vi.waitFor(() => expect(parsed(socket.sent)[4]).toMatchObject({ ok: false, error: { code: 'failed' } }));
});

it('loads the page again when Foundry reconnects, even while the game is still loading', async () => {
  const { hooks, reconnect, reload } = stubFoundry();
  await import('./index');
  hooks.get('init')?.();
  expect(reload).not.toHaveBeenCalled();
  reconnect[0]?.();
  expect(reload).toHaveBeenCalledOnce();
});

it.each([
  ['at init, before Foundry has a user', undefined, 1],
  ['without the token', {}, 0],
])('listens for the reconnect %s: handlers', async (_case, bridge, count) => {
  const { hooks, reconnect } = stubFoundry(bridge && { bridge });
  vi.stubGlobal('game', { ...game, user: null });
  await import('./index');
  hooks.get('init')?.();
  expect(reconnect).toHaveLength(count);
});

it('says so when it cannot start', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const foundry = stubFoundry();
  vi.stubGlobal('indexedDB', { open: () => { throw new Error('no storage'); } });
  await import('./index');
  await foundry.hooks.get('ready')?.();
  expect(error).toHaveBeenCalledWith(expect.stringContaining('no storage'));
  expect(foundry.sockets).toEqual([]);
});
