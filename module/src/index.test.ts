import { PROTOCOL_VERSION } from '@dungeon/shared';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DM = 'dmUser0000000001';
const TOKEN = 'not-a-real-token-0123456789abcdef';

type Hook = (...args: unknown[]) => unknown;
/** Foundry's globals, as far as the module uses them, with the shapes of 13.351. */
function stubFoundry({ isGM = true, bridge = { url: 'ws://127.0.0.1:3100', token: TOKEN } }: { isGM?: boolean; bridge?: object } = {}) {
  const hooks = new Map<string, Hook>();
  const world: Record<string, unknown> = {};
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
  const roll = { formula: '1d20 + 3', total: 10, dice: [{ faces: 20, results: [{ result: 7 }] }], toMessage: vi.fn<(...args: unknown[]) => Promise<object>>(() => Promise.resolve({ id: 'x' })) };
  const actor = {
    id: 'actor00000000001', name: 'Tordek', type: 'character', hasPlayerOwner: true, testUserPermission: (user: { id: string }, level: string) => user.id === 'player0000000001' && level === 'OWNER',
    items: new Map(),
    system: { attributes: { hp: { value: 5 }, death: { success: 0, failure: 0 } } },
  };
  const togglePause = vi.fn();
  for (const [name, value] of Object.entries({
    Hooks: { on, once: on },
    WebSocket: FakeWebSocket,
    indexedDB: new IDBFactory(),
    location: { reload },
    CONFIG: { sounds: { notification: 'sounds/notify.wav' }, DND5E: { abilities: {}, skills: { prc: { label: 'Perception' } }, tools: { thief: {} }, attackModes: { twoHanded: { label: 'Two-Handed' } } } },
    Roll: class { evaluate = () => Promise.resolve(roll); },
    foundry: { applications: { api: { ApplicationV2: class {} } }, data: { fields: { NumberField: class {} } } },
    ChatMessage: { implementation: { create } },
    game: {
      version: '13.351',
      world: { id: 'my-world' },
      system: { version: '5.2.5' },
      modules: new Map([['claude-dungeon-master', { version: '0.1.0' }]]),
      user: { id: DM, name: 'Dungeon Master', isGM },
      users: [{ id: DM, name: 'Dungeon Master', isGM: true }, { id: 'player0000000001', name: 'Ann', isGM: false }],
      packs: [],
      settings: { register, registerMenu: vi.fn(), get: (_module: string, key: string) => (key === 'bridge' ? bridge : world[key]) },
      paused: true,
      togglePause,
      socket: { connected: true, io: { on: (name: string, run: Hook) => name === 'reconnect' && reconnect.push(run) } },
      messages,
      actors: new Map([['actor00000000001', actor]]),
      combats: [],
    },
  })) {
    vi.stubGlobal(name, value);
  }
  return { world, hooks, sockets, reconnect, register, create, messages, reload, roll, togglePause };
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
    flags: {},
  });
  hooks.get('createChatMessage')?.();
  expect(parsed(socket.sent)[1]).toEqual({ type: 'settings', quietSeconds: 8, companions: [] });
  expect(parsed(socket.sent)[2]).toEqual({ type: 'fight', fight: null });
  expect(parsed(socket.sent)[3]).toEqual({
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
  await vi.waitFor(() => expect(parsed(socket.sent)[4]).toMatchObject({ ok: true, data: { messageId: 'posted0000000001' } }));
  expect(create).toHaveBeenCalledWith({ content: '&lt;Hi&gt;', speaker: { alias: 'Dungeon Master' }, whisper: [] });

  socket.emit('message', {
    data: JSON.stringify({ type: 'command', id: 'private', name: 'post_chat', args: { text: 'Psst', to: ['player0000000001'] } }),
  });
  await vi.waitFor(() => expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ whisper: ['player0000000001'] })));
  await vi.waitFor(() => expect(parsed(socket.sent)).toHaveLength(6));

  // Another module may cancel the creation; Foundry then gives nothing.
  create.mockResolvedValueOnce(undefined);
  post('c2');
  await vi.waitFor(() => expect(parsed(socket.sent)[6]).toMatchObject({ ok: false, error: { code: 'failed' } }));
});

it.each(['createSetting', 'updateSetting'])('passes on a quiet time that is saved, as %s, without a reload', async (hook) => {
  const { hooks, sockets, world, reload } = await start();
  const [socket] = sockets;
  socket?.emit('open');
  socket?.emit('message', { data: JSON.stringify({ type: 'welcome', protocol: PROTOCOL_VERSION }) });
  world.quietSeconds = 45;
  hooks.get(hook)?.();
  expect(parsed(socket?.sent ?? []).at(-1)).toEqual({ type: 'settings', quietSeconds: 45, companions: [] });
  expect(reload).not.toHaveBeenCalled();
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

describe('through Foundry', () => {
  const MODULE = 'claude-dungeon-master';
  const PLAYER = 'player0000000001';
  /** Starts the module and gives a way to run commands. */
  async function running() {
    const foundry = await start();
    const [socket] = foundry.sockets;
    if (!socket) throw new Error('not connected');
    socket.emit('open');
    socket.emit('message', { data: JSON.stringify({ type: 'welcome', protocol: PROTOCOL_VERSION }) });
    let count = 0;
    const command = async (name: string, args: object, id = `c${++count}`) => {
      const before = socket.sent.length;
      socket.emit('message', { data: JSON.stringify({ type: 'command', id, name, args }) });
      await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThan(before));
      return parsed(socket.sent).at(-1);
    };
    return { ...foundry, socket, command };
  }
  const request = { requestId: 'turn-1-1', actorId: 'actor00000000001', roll: { kind: 'skill', skill: 'prc' }, advantage: 'normal', reason: 'Listen' };

  it('a roll card is posted once, even if its record was lost, and closed', async () => {
    const { command, create, messages } = await running();
    expect(await command('post_roll_request', request)).toMatchObject({ ok: true, data: { name: 'Tordek', asked: [PLAYER] } });
    const card = create.mock.calls[0]?.[0] as { content: string; whisper: string[]; flags: object };
    expect(card).toMatchObject({ whisper: [], flags: { [MODULE]: { rollRequest: { id: 'turn-1-1', asked: [PLAYER], private: false } } } });
    expect(card.content).toContain('Perception check');
    const update = vi.fn(() => Promise.resolve());
    messages.push({ ...card, id: 'card000000000001', author: { id: DM, isGM: true }, rolls: [], speaker: {}, update });
    expect(await command('post_roll_request', request, 'other')).toMatchObject({ ok: true, data: { asked: [PLAYER] } });
    expect(create).toHaveBeenCalledOnce();
    expect(await command('close_roll_request', { requestId: 'turn-1-1', outcome: 'rolled' })).toMatchObject({ data: { found: true } });
    expect(update).toHaveBeenCalledWith({ [`flags.${MODULE}.rollRequest.closed`]: 'rolled' });
  });

  describe('a reminder to roll', () => {
    it('says which way to use the weapon, and is posted for each roll that missed it', async () => {
      const { command, card, reminders } = await asked();
      Object.assign(card.flags[MODULE]?.rollRequest ?? {}, { roll: { kind: 'attack', item: 'item000000000001', activity: 'activity00000001', mode: 'twoHanded' } });
      const wrong = { requestId: 'turn-1-1', because: 'mode' as const };
      expect(await command('remind_roll', { ...wrong, miss: 1 })).toMatchObject({ data: { posted: true } });
      expect(await command('remind_roll', { ...wrong, miss: 1 })).toMatchObject({ data: { posted: false } });
      expect(await command('remind_roll', { ...wrong, miss: 2 })).toMatchObject({ data: { posted: true } });
      expect(reminders()).toHaveLength(2);
      expect(reminders()[0]?.content).toMatch(/Two-Handed.*attack mode/i);
    });

    const remind = { requestId: 'turn-1-1' };
    /** With the card in the chat log, and whatever is posted from then on. */
    async function asked(to?: string) {
      const run = await running();
      run.create.mockImplementation((data) => {
        const id = `m${String(run.messages.length).padStart(15, '0')}`;
        run.messages.push({ rolls: [], speaker: {}, ...data, id, author: { id: DM, isGM: true } });
        return Promise.resolve({ id });
      });
      await run.command('post_roll_request', { ...request, ...(to && { to }) });
      const card = run.messages[0] as { flags: Record<string, { rollRequest: object }> };
      const reminders = () => run.create.mock.calls.slice(1).map(([data]) => data as { content: string; whisper: string[] });
      return { ...run, card, reminders };
    }

    it('names the character and the roll, and is posted once even if its record was lost', async () => {
      const { command, reminders } = await asked();
      expect(await command('remind_roll', remind, 'a')).toMatchObject({ ok: true, data: { posted: true } });
      expect(await command('remind_roll', remind, 'a')).toMatchObject({ ok: true });
      expect(await command('remind_roll', remind, 'b')).toMatchObject({ ok: true, data: { posted: false } });
      expect(reminders()).toHaveLength(1);
      expect(reminders()[0]?.content).toMatch(/Tordek.*Perception check.*Roll/);
      expect(reminders()[0]?.whisper).toEqual([]);
    });

    it('says once why a roll on the sheet did not count, also after one that did not', async () => {
      const { command, reminders } = await asked();
      await command('remind_roll', remind);
      expect(await command('remind_roll', { ...remind, because: 'advantage' })).toMatchObject({ data: { posted: true } });
      expect(await command('remind_roll', { ...remind, because: 'advantage' })).toMatchObject({ data: { posted: false } });
      expect(await command('remind_roll', remind, 'late')).toMatchObject({ data: { posted: false } });
      expect(reminders()).toHaveLength(2);
      expect(reminders()[0]?.content).not.toMatch(/advantage/);
      expect(reminders()[1]?.content).toMatch(/Tordek.*Perception check.*sheet.*advantage.*Roll/);
    });

    it('is whispered if the card was', async () => {
      const { command, reminders } = await asked(PLAYER);
      await command('remind_roll', remind);
      expect(reminders()[0]?.whisper).toEqual([PLAYER]);
    });

    it('is not posted once the player has rolled, even if the service does not know yet', async () => {
      const { command, reminders, messages } = await asked();
      const roll = (id: string) => ({ id: 'r', author: { id, isGM: false }, rolls: [], speaker: {}, flags: { [MODULE]: { rollResult: 'turn-1-1' } } });
      messages.push(roll(PLAYER));
      expect(await command('remind_roll', remind)).toMatchObject({ data: { posted: false } });
      messages.pop();
      // Somebody who was not asked cannot call it off.
      messages.push(roll('player0000000009'));
      expect(await command('remind_roll', remind)).toMatchObject({ data: { posted: true } });
      expect(reminders()).toHaveLength(1);
    });

    it('is not posted for a card that is closed or gone', async () => {
      const { command, reminders, card, messages } = await asked();
      Object.assign(card.flags[MODULE]?.rollRequest ?? {}, { closed: 'withdrawn' });
      expect(await command('remind_roll', remind)).toMatchObject({ data: { posted: false } });
      messages.length = 0;
      expect(await command('remind_roll', remind)).toMatchObject({ data: { posted: false } });
      expect(reminders()).toEqual([]);
    });
  });

  it('a card for a private turn is whispered to that player', async () => {
    const { command, create } = await running();
    await command('post_roll_request', { ...request, to: PLAYER });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ whisper: [PLAYER] }));
  });

  it.each([
    ['a character that is not there', { actorId: 'actor00000000009' }],
    ['a private request to someone who does not own the character', { to: 'player0000000009' }],
    ['a tool that does not exist', { roll: { kind: 'tool', tool: 'spoon', ability: 'dex' } }],
    ['a death save above 0 hit points', { roll: { kind: 'death' } }],
  ])('no card is posted for %s', async (_case, change) => {
    const { command, create } = await running();
    expect(await command('post_roll_request', { ...request, ...change })).toMatchObject({ ok: false, error: { code: 'rejected' } });
    expect(create).not.toHaveBeenCalled();
  });

  it('hidden dice post nothing, and shown dice go to those who may see them', async () => {
    const { command, create, roll } = await running();
    expect(await command('roll_dice', { formula: '1d20+3' })).toMatchObject({ ok: true, data: { roll: { total: 10, dice: [{ results: [{ result: 7, active: true }] }] } } });
    expect(create).not.toHaveBeenCalled();
    expect(roll.toMessage).not.toHaveBeenCalled();
    await command('roll_dice', { formula: '1d20+3', show: { label: 'Guard <b>' } });
    expect(roll.toMessage).toHaveBeenLastCalledWith(expect.objectContaining({ flavor: 'Guard &lt;b&gt;' }), { rollMode: 'publicroll' });
    await command('roll_dice', { formula: '1d20+3', show: { label: 'Guard', to: PLAYER } });
    expect(roll.toMessage).toHaveBeenLastCalledWith(expect.objectContaining({ whisper: [PLAYER] }), { rollMode: 'gmroll' });
  });
});

it('unpauses the game when the DM comes in, so that the players can move', async () => {
  const { togglePause } = await start();
  expect(togglePause).toHaveBeenCalledExactlyOnceWith(false, { broadcast: true });
});

it('leaves the pause alone in the browser of anyone else', async () => {
  const { togglePause } = await start({ isGM: false });
  expect(togglePause).not.toHaveBeenCalled();
});
