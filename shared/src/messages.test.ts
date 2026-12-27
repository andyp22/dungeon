import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, parseModuleMessage, parseServiceMessage } from './index';

const TOKEN = 'not-a-real-token-0123456789abcdef';

const hello = {
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  token: TOKEN,
  worldId: 'my-world',
  userId: 'dmUser0000000001',
  versions: { foundry: '13.351', system: '5.2.5', module: '0.1.0' },
};
const player = { userId: 'player0000000001', name: 'Ann', isGm: false };
const chat = {
  type: 'chat',
  messageId: 'message000000001',
  author: player,
  speaker: { alias: 'Tordek', actor: { id: 'actor00000000001', ownedByAuthor: true } },
  content: '<p>I open the door</p>',
  whisperTo: [],
};
const rollResult = {
  type: 'roll-result',
  messageId: 'message000000002',
  requestId: 'request-1',
  author: player,
  actor: { id: 'actor00000000001', ownedByAuthor: true },
  rolls: [
    {
      formula: '2d20kh + 5',
      total: 19,
      dice: [
        {
          faces: 20,
          results: [
            { result: 14, active: true },
            { result: 3, active: false },
          ],
        },
      ],
    },
  ],
};

const accepted = (message: object) => ({ ok: true, message });
const without = (message: object, key: string) =>
  Object.fromEntries(Object.entries(message).filter(([name]) => name !== key));

describe('messages from the module', () => {
  it.each([
    ['hello', hello],
    ['pong', { type: 'pong', seq: 7, foundryConnected: true }],
    ['successful command result', { type: 'command-result', id: 'c1', ok: true, data: { messageId: 'message000000003' } }],
    [
      'failed command result',
      { type: 'command-result', id: 'c1', ok: false, error: { code: 'failed', message: 'It broke' } },
    ],
    ['chat', chat],
    ['chat whispered by a user with no character', { ...chat, speaker: { alias: 'Ann', actor: null }, whisperTo: ['dmUser0000000001'] }],
    ['roll result', rollResult],
  ])('accepts a %s', (_name, message) => {
    expect(parseModuleMessage(JSON.stringify(message))).toEqual(accepted(message));
  });

  it('accepts a hello from another protocol version, so the service can say why it refuses', () => {
    const other = { ...hello, protocol: PROTOCOL_VERSION + 1 };
    expect(parseModuleMessage(JSON.stringify(other))).toEqual(accepted(other));
  });

  it.each(['protocol', 'token', 'worldId', 'userId'])('rejects a hello without %s', (key) => {
    expect(parseModuleMessage(JSON.stringify(without(hello, key))).ok).toBe(false);
  });

  it('rejects an empty token', () => {
    expect(parseModuleMessage(JSON.stringify({ ...hello, token: '' })).ok).toBe(false);
  });

  // Players write these, so whatever the DM side needs to check them may not be missing.
  it.each(['messageId', 'author', 'speaker', 'whisperTo'])('rejects chat without %s', (key) => {
    expect(parseModuleMessage(JSON.stringify(without(chat, key))).ok).toBe(false);
  });

  it.each(['messageId', 'requestId', 'author', 'actor', 'rolls'])('rejects a roll result without %s', (key) => {
    expect(parseModuleMessage(JSON.stringify(without(rollResult, key))).ok).toBe(false);
  });

  it.each([
    ['no rolls', []],
    ['a total that is not a number', [{ ...rollResult.rolls[0], total: '20' }]],
  ])('rejects a roll result with %s', (_name, rolls) => {
    expect(parseModuleMessage(JSON.stringify({ ...rollResult, rolls })).ok).toBe(false);
  });

  it('rejects an actor whose ownership is not stated', () => {
    const actor = { id: 'actor00000000001' };
    expect(parseModuleMessage(JSON.stringify({ ...rollResult, actor })).ok).toBe(false);
  });

  it.each([
    ['text that is not JSON', 'nope'],
    ['JSON that is not an object', 'null'],
    ['an unknown type', '{"type":"steal-secrets"}'],
    ['a message only the service sends', '{"type":"ping","seq":1}'],
  ])('rejects %s', (_name, raw) => {
    expect(parseModuleMessage(raw)).toEqual({ ok: false, error: expect.any(String) });
  });

  it('names the bad field but never repeats the token', () => {
    const result = parseModuleMessage(JSON.stringify({ ...hello, worldId: 5 }));
    expect(result).toEqual({ ok: false, error: expect.stringContaining('worldId') });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    const broken = parseModuleMessage(`{"type":"hello","token":"${TOKEN}`);
    expect(broken.ok).toBe(false);
    expect(JSON.stringify(broken)).not.toContain(TOKEN);
    const bare = parseModuleMessage(TOKEN);
    expect(JSON.stringify(bare)).not.toContain(TOKEN.slice(0, 8));
  });
});

describe('messages from the service', () => {
  it.each([
    ['welcome', { type: 'welcome', protocol: PROTOCOL_VERSION }],
    ['refusal', { type: 'refused', protocol: PROTOCOL_VERSION, reason: 'bad-token' }],
    ['refusal of another version', { type: 'refused', protocol: PROTOCOL_VERSION + 1, reason: 'protocol-mismatch' }],
    ['ping', { type: 'ping', seq: 7 }],
    ['command', { type: 'command', id: 'c1', name: 'post_chat', args: { text: 'Hello' } }],
    ['command it does not know', { type: 'command', id: 'c1', name: 'from_the_future', args: {} }],
  ])('accepts a %s', (_name, message) => {
    expect(parseServiceMessage(JSON.stringify(message))).toEqual(accepted(message));
  });

  it.each(['', 'x'.repeat(129)])('rejects a command whose id cannot be recorded', (id) => {
    const command = { type: 'command', id, name: 'post_chat', args: { text: 'Hello' } };
    expect(parseServiceMessage(JSON.stringify(command)).ok).toBe(false);
  });

  it('rejects a message only the module sends', () => {
    expect(parseServiceMessage(JSON.stringify(hello)).ok).toBe(false);
  });
});
