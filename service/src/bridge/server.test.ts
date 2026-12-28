import { CLOSE_REPLACED, MAX_PAYLOAD_BYTES, type ModuleMessage, PROTOCOL_VERSION, type ServiceMessage } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { type Bridge, startBridge } from './server';

const TOKEN = '0123456789abcdef0123456789abcdef';
const DM = 'dmUser0000000001';
const GAME = { worldId: 'my-world', userId: DM };
const hello = {
  type: 'hello' as const,
  protocol: PROTOCOL_VERSION,
  token: TOKEN,
  worldId: 'my-world',
  userId: DM,
  versions: { foundry: '13.351', system: '5.2.5', module: '0.1.0' },
};
const chat = {
  type: 'chat' as const,
  messageId: 'message000000001',
  author: { userId: 'player0000000001', name: 'Ann', isGm: false },
  speaker: { alias: 'Tordek', actor: null },
  content: 'I open the door',
  whisperTo: [],
};
const command = { id: 'c1', name: 'post_chat' as const, args: { text: 'Hello' } };
const applied = { type: 'command-result' as const, id: 'c1', ok: true as const, data: { messageId: 'posted0000000001' } };

const onChat = vi.fn<(event: unknown, client: unknown) => Promise<void>>();
const onRoll = vi.fn<(event: unknown, client: unknown) => Promise<void>>();
const onAction = vi.fn<(event: unknown, client: unknown) => Promise<void>>();
const onFight = vi.fn();
const onSettings = vi.fn();
const onConnect = vi.fn();
const log = vi.fn();
let bridge: Bridge;
let clients: WebSocket[] = [];

/** Stands in for the module. Answers pings unless told not to. */
async function connect(first: object | string | null = hello, { pongs = true, foundryConnected = true } = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${bridge.port}`);
  clients.push(socket);
  const received: ServiceMessage[] = [];
  let code: number | undefined;
  socket.on('error', () => {});
  socket.on('close', (value) => (code = value));
  const send = (message: ModuleMessage | object | string) =>
    socket.send(typeof message === 'string' ? message : JSON.stringify(message));
  socket.on('message', (data) => {
    // ws hands over a Buffer here.
    const message = JSON.parse((data as Buffer).toString()) as ServiceMessage;
    if (message.type !== 'ping') received.push(message);
    else if (pongs) send({ type: 'pong', seq: message.seq, foundryConnected });
  });
  await new Promise((resolve) => socket.on('open', resolve));
  if (first) send(first);
  return {
    received,
    send,
    drop: () => socket.terminate(),
    closed: () => vi.waitFor(() => expect(code).toBeDefined()).then(() => code),
    got: (type: ServiceMessage['type'], count = 1) =>
      vi.waitFor(() => {
        const found = received.filter((message) => message.type === type);
        expect(found).toHaveLength(count);
        return found;
      }),
  };
}
const module = async (options?: Parameters<typeof connect>[1]) => {
  const client = await connect(hello, options);
  await client.got('welcome');
  return client;
};

beforeEach(async () => {
  vi.clearAllMocks();
  onChat.mockResolvedValue();
  onRoll.mockResolvedValue();
  onAction.mockResolvedValue();
  bridge = await startBridge({
    host: '127.0.0.1',
    port: 0,
    token: TOKEN,
    onChat,
    onRoll,
    onAction,
    onFight,
    onSettings,
    onConnect,
    log,
    timing: { helloMs: 100, pingMs: 20, pongMs: 100, commandMs: 400, chatRetryMs: 10 },
  });
});
afterEach(async () => {
  for (const socket of clients) socket.terminate();
  clients = [];
  await bridge.close();
});

describe('the first message', () => {
  it('is answered with a welcome when the token is right', async () => {
    expect((await module()).received).toEqual([{ type: 'welcome', protocol: PROTOCOL_VERSION }]);
  });

  it.each([
    ['bad-token', { ...hello, token: 'wrong' }],
    ['bad-token', { ...hello, token: 'wrong', protocol: PROTOCOL_VERSION + 1 }],
    ['protocol-mismatch', { ...hello, protocol: PROTOCOL_VERSION + 1 }],
  ])('is refused with %s, and the connection closed', async (reason, first) => {
    const client = await connect(first);
    await client.closed();
    expect(client.received).toEqual([{ type: 'refused', protocol: PROTOCOL_VERSION, reason }]);
  });

  it.each([
    ['is not a hello', chat],
    ['is garbage', '{'],
    ['is too big', 'x'.repeat(MAX_PAYLOAD_BYTES + 1)],
    ['never comes', null],
  ])('closes the connection when it %s', async (_case, first) => {
    const client = await connect(first);
    await client.closed();
    expect(client.received).toEqual([]);
    expect(onChat).not.toHaveBeenCalled();
  });

  it('never writes the token to the log', async () => {
    await module();
    await (await connect({ ...hello, extra: 1 })).closed();
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });
});

it('reports a module of another version as something only the user can fix', async () => {
  expect(bridge.blocked()).toBeNull();
  await (await connect({ ...hello, token: 'wrong', protocol: PROTOCOL_VERSION + 1 })).closed();
  expect(bridge.blocked()).toBeNull();
  await (await connect({ ...hello, protocol: PROTOCOL_VERSION + 1 })).closed();
  expect(bridge.blocked()).toMatch(/npm run module:install/);
});

describe('the one module client', () => {
  it('is replaced by a newer one', async () => {
    const old = await module();
    const newer = await module();
    expect(await old.closed()).toBe(CLOSE_REPLACED);
    const result = bridge.execute(command, GAME);
    await newer.got('command');
    newer.send(applied);
    expect(await result).toEqual(applied);
  });

  it('is announced with its world and user, and a stranger is not', async () => {
    await (await connect({ ...hello, token: 'wrong' })).closed();
    expect(onConnect).not.toHaveBeenCalled();
    await module();
    expect(onConnect).toHaveBeenCalledExactlyOnceWith(GAME);
  });

  it('is not replaced by a stranger', async () => {
    const client = await module();
    await (await connect({ ...hello, token: 'wrong' })).closed();
    client.send(chat);
    await client.got('chat-received');
  });
});

describe('the heartbeat', () => {
  it('records when the module and Foundry were last both there', async () => {
    expect(bridge.lastHealthyAt()).toBe(0);
    await module();
    await vi.waitFor(() => expect(Date.now() - bridge.lastHealthyAt()).toBeLessThan(50));
  });

  it('is not healthy while Foundry is disconnected', async () => {
    await module({ foundryConnected: false });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(bridge.lastHealthyAt()).toBe(0);
  });

  it('closes a connection that stops answering', async () => {
    const client = await module({ pongs: false });
    await client.closed();
    expect(bridge.lastHealthyAt()).toBe(0);
  });
});

describe('chat', () => {
  it('is handed over with its world and user, then confirmed', async () => {
    const client = await module();
    let done = () => {};
    onChat.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    client.send(chat);
    await vi.waitFor(() => expect(onChat).toHaveBeenCalledWith(chat, { worldId: 'my-world', userId: DM }));
    expect(client.received).toHaveLength(1);
    done();
    expect(await client.got('chat-received')).toEqual([{ type: 'chat-received', messageId: chat.messageId }]);
  });

  it('that is rejected again and again is tried more and more slowly, on the same connection', async () => {
    const client = await module();
    onChat.mockRejectedValue(new Error('database down'));
    client.send(chat);
    await new Promise((resolve) => setTimeout(resolve, 300));
    // After 10, 30, 70 and 150 ms, and next after 310 ms.
    expect(onChat.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(onChat.mock.calls.length).toBeLessThanOrEqual(6);
    expect(Date.now() - bridge.lastHealthyAt()).toBeLessThan(100);
    expect(client.received).toHaveLength(1);
    expect(log.mock.calls.filter(([line]) => String(line).includes('database down'))).toHaveLength(1);

    const other = { ...chat, messageId: 'message000000002' };
    onChat.mockResolvedValue();
    client.send(other);
    await client.got('chat-received', 2);
    expect(client.received.slice(1)).toEqual(
      expect.arrayContaining([chat, other].map(({ messageId }) => ({ type: 'chat-received', messageId }))),
    );
  });

  it('is no longer tried once the connection is gone, as the module sends it again', async () => {
    const client = await module();
    onChat.mockRejectedValue(new Error('database down'));
    client.send(chat);
    await vi.waitFor(() => expect(onChat).toHaveBeenCalled());
    client.drop();
    await client.closed();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const tries = onChat.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(onChat).toHaveBeenCalledTimes(tries);
  });
});

it('keeps nothing of what was taken for as long as the connection lasts', async () => {
  const warned = vi.fn();
  process.on('warning', warned);
  const client = await module();
  for (let i = 0; i < 15; i++) client.send({ ...chat, messageId: `message0000000${String(i).padStart(2, '0')}` });
  await client.got('chat-received', 15);
  await new Promise((resolve) => setTimeout(resolve, 10));
  process.off('warning', warned);
  expect(warned).not.toHaveBeenCalled();
});

it('hands over a roll like chat: confirmed once it is taken, and tried again until then', async () => {
  const roll = {
    type: 'roll-result' as const, messageId: 'message000000003', requestId: 'r1', author: chat.author, actor: { id: 'actor00000000001', ownedByAuthor: true },
    rolls: [{ formula: '1d20', total: 7, dice: [{ faces: 20, results: [{ result: 7, active: true }] }] }],
  };
  const client = await module();
  onRoll.mockRejectedValueOnce(new Error('not yet'));
  client.send(roll);
  expect(await client.got('chat-received')).toEqual([{ type: 'chat-received', messageId: roll.messageId }]);
  expect(onRoll.mock.calls).toEqual([[roll, GAME], [roll, GAME]]);
});

describe('a command', () => {
  it('waits for the module to connect', async () => {
    const result = bridge.execute(command, GAME);
    const client = await module();
    expect(await client.got('command')).toEqual([{ type: 'command', ...command }]);
    client.send(applied);
    expect(await result).toEqual(applied);
  });

  it('is sent again with the same id when the connection drops before the answer', async () => {
    const first = await module();
    const result = bridge.execute(command, GAME);
    await first.got('command');
    first.drop();
    const second = await module();
    await second.got('command');
    second.send(applied);
    expect(await result).toEqual(applied);
  });

  it.each([
    ['world', { ...hello, worldId: 'other-world' }],
    ['user', { ...hello, userId: 'dmUser0000000002' }],
  ])('is never sent to another %s', async (_case, other) => {
    const stranger = await connect(other);
    await stranger.got('welcome');
    const result = bridge.execute(command, GAME);
    const back = await module();
    await back.got('command');
    back.send(applied);
    expect(await result).toEqual(applied);
    expect(stranger.received).toHaveLength(1);

    void bridge.execute({ ...command, id: 'c2' }, GAME).catch(() => {});
    await back.got('command', 2);
    const again = await connect(other);
    await again.got('welcome');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(again.received).toHaveLength(1);
  });

  it('is not sent again once answered', async () => {
    const first = await module();
    const result = bridge.execute(command, GAME);
    await first.got('command');
    first.send(applied);
    await result;
    first.drop();
    expect((await module()).received).toHaveLength(1);
  });

  it('gives a failure as a result', async () => {
    const client = await module();
    const result = bridge.execute(command, GAME);
    const failed = { type: 'command-result', id: 'c1', ok: false, error: { code: 'failed', message: 'no' } };
    client.send(failed);
    expect(await result).toEqual(failed);
  });

  it('rejects when no answer comes in time, and can then be tried again', async () => {
    await expect(bridge.execute(command, GAME)).rejects.toThrow(/c1/);
    const client = await module();
    expect(client.received).toHaveLength(1);
    const again = bridge.execute(command, GAME);
    await client.got('command');
    client.send(applied);
    expect(await again).toEqual(applied);
  });

  it('asked for twice at once gives both callers the one answer', async () => {
    const client = await module();
    const both = Promise.all([bridge.execute(command, GAME), bridge.execute(command, GAME)]);
    await client.got('command');
    client.send(applied);
    expect(await both).toEqual([applied, applied]);
  });

  it('rejects when the bridge closes', async () => {
    const result = expect(bridge.execute(command, GAME)).rejects.toThrow(/closed/);
    await bridge.close();
    await result;
  });
});

it('hands over what a player did in Foundry until it is kept', async () => {
  const action = {
    type: 'action' as const, messageId: 'message000000004', author: chat.author, creature: { id: 'actor00000000001', name: 'Tordek' }, private: false,
    action: { kind: 'move' as const, from: { col: 0, row: 0 }, to: { col: 1, row: 0 }, feet: 5 },
  };
  onAction.mockRejectedValueOnce(new Error('database away'));
  const client = await module();
  client.send(action);
  await client.got('chat-received');
  expect(onAction.mock.calls).toEqual([[action, GAME], [action, GAME]]);
});

it('tells how the fight stands, with no answer', async () => {
  const client = await module();
  client.send({ type: 'fight', fight: null });
  await vi.waitFor(() => expect(onFight).toHaveBeenCalledExactlyOnceWith(null, GAME));
  expect(client.received).toHaveLength(1);
});

it('passes on the settings of the world, and nothing that is not valid', async () => {
  const client = await module();
  client.send({ type: 'settings', quietSeconds: 0 });
  client.send({ type: 'settings', quietSeconds: 20 });
  await vi.waitFor(() => expect(onSettings).toHaveBeenCalledExactlyOnceWith({ quietSeconds: 20 }, GAME));
  expect(client.received).toHaveLength(1);
});

it('listens on the given host only', () => {
  expect(bridge.address).toBe('127.0.0.1');
});

it('fails to start when the port is taken', async () => {
  const again = startBridge({ host: '127.0.0.1', port: bridge.port, token: TOKEN, onChat, onRoll, onAction, onFight, onSettings, onConnect, log });
  await expect(again).rejects.toThrow(/EADDRINUSE/);
});
