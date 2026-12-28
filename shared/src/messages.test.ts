import { describe, expect, it } from 'vitest';
import { LIMITS, MAX_PAYLOAD_BYTES, PROTOCOL_VERSION, QUIET_SECONDS, parseModuleMessage, parseServiceMessage } from './index';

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

/** A copy of the message with one nested field replaced, or removed when the value is undefined. */
function change(message: object, path: string, value: unknown): string {
  const copy = JSON.parse(JSON.stringify(message)) as Record<string, unknown>;
  const keys = path.split('.');
  const last = keys.pop() ?? '';
  let target = copy;
  for (const key of keys) target = target[key] as Record<string, unknown>;
  // A typo in a path would otherwise look like a rejected message.
  if (!Object.hasOwn(target, last)) throw new Error(`no ${path} in the message`);
  target[last] = value;
  return JSON.stringify(copy);
}
const whisper = { ...chat, whisperTo: ['dmUser0000000001'] };
const post = { type: 'command', id: 'c1', name: 'post_chat', args: { text: 'Hello' } };
const succeeded = { type: 'command-result', id: 'c1', ok: true, data: {} };
const failed = { type: 'command-result', id: 'c1', ok: false, error: { code: 'failed', message: 'It broke' } };
const pong = { type: 'pong', seq: 7, foundryConnected: true };
const welcome = { type: 'welcome', protocol: PROTOCOL_VERSION };
const refused = { ...welcome, type: 'refused', reason: 'bad-token' };
const ping = { type: 'ping', seq: 7 };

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
    ['settings message', { type: 'settings', quietSeconds: 2.5 }],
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

  it.each([QUIET_SECONDS.min, QUIET_SECONDS.default, QUIET_SECONDS.max])('accepts a quiet time of %d s', (quietSeconds) => {
    expect(parseModuleMessage(JSON.stringify({ type: 'settings', quietSeconds })).ok).toBe(true);
  });

  it.each([undefined, null, '8', 0, 0.9, -8, 300.1, 1e9])('rejects a quiet time of %j', (quietSeconds) => {
    expect(parseModuleMessage(JSON.stringify({ type: 'settings', quietSeconds })).ok).toBe(false);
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
    ['receipt for a chat event', { type: 'chat-received', messageId: 'message000000001' }],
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

describe('fields the DM side relies on', () => {
  it.each<[string, object, string[], unknown[]]>([
    ['pong', pong, ['foundryConnected'], [undefined, null, 'true', 1]],
    ['chat', chat, ['author.isGm', 'speaker.actor.ownedByAuthor'], [undefined, null, 'false', 0]],
    ['roll', rollResult, ['author.isGm', 'actor.ownedByAuthor', 'rolls.0.dice.0.results.0.active'], [undefined, null, 'false', 0]],
    ['chat', chat, ['author.userId', 'speaker.actor.id', 'messageId'], [undefined, null, '', 'short', 'message00000000!1', 'x'.repeat(17)]],
    ['roll', rollResult, ['author.userId', 'actor.id', 'messageId'], [undefined, null, '', 'short', 'x'.repeat(17)]],
    ['whisper', whisper, ['whisperTo.0'], [null, 5, '', 'Ann', 'x'.repeat(17)]],
    ['chat', chat, ['author.name', 'speaker.alias', 'content'], [undefined, null, 5]],
    ['chat', chat, ['speaker.actor'], [undefined, 'actor00000000001', {}]],
    ['chat', chat, ['author', 'speaker'], [undefined, null, {}]],
    ['roll', rollResult, ['author', 'actor'], [undefined, null, {}]],
    ['roll', rollResult, ['requestId'], [undefined, null, '', 'x'.repeat(129)]],
    ['roll', rollResult, ['rolls.0.formula'], [undefined, null, 5]],
    ['roll', rollResult, ['rolls.0.total'], [undefined, null, '19']],
    ['roll', rollResult, ['rolls.0.dice'], [undefined, null]],
    ['roll', rollResult, ['rolls.0.dice.0.faces'], [undefined, null, '20', 0, -20, 20.5]],
  ])('are checked in a %s: %#', (_name, message, paths, values) => {
    for (const path of paths) {
      for (const value of values) {
        expect(parseModuleMessage(change(message, path, value)).ok, `${path} = ${String(value)}`).toBe(false);
      }
    }
  });
});

describe('dice', () => {
  const roll = (formula: string, total: number, faces: number, results: object[]) =>
    parseModuleMessage(JSON.stringify({ ...rollResult, rolls: [{ formula, total, dice: [{ faces, results }] }] }));

  // Shapes from Foundry 13.351, client/dice/terms/die.mjs.
  it.each<[string, number, number, object[]]>([
    ['1d20min10 + 5', 15, 20, [{ result: 3, active: true, count: 10 }]],
    ['1d8max6', 6, 8, [{ result: 8, active: true, count: 6 }]],
    ['1d20r1=1', 12, 20, [{ result: 1, active: false }, { result: 12, active: true }]],
    ['2d6cs>4', 1, 6, [{ result: 5, active: true, count: 1 }, { result: 2, active: true, count: 0 }]],
    ['1d6sf<3', -2, 6, [{ result: 2, active: true, count: -2 }]],
  ])('accepts an honest %s', (formula, total, faces, results) => {
    expect(roll(formula, total, faces, results)).toMatchObject({ ok: true, message: { rolls: [{ dice: [{ results }] }] } });
  });

  it.each([0, -1, 21, 14.5, '14', null])('rejects %j on a d20', (result) => {
    expect(roll('1d20', 14, 20, [{ result, active: true }]).ok).toBe(false);
  });

  it.each([21, -21, 1.5, '10', null])('rejects a d20 counted as %j', (count) => {
    expect(roll('1d20min10', 10, 20, [{ result: 3, active: true, count }]).ok).toBe(false);
  });

  it('rejects a die that was never rolled', () => {
    expect(roll('1d20', 14, 20, []).ok).toBe(false);
  });

  it.each(['1d20 + 5', 'd20', '1D20', '(1 + 1)d6', '2d(4)', '1[flat] + 1d4[fire]'])('rejects a total for %s without dice', (formula) => {
    expect(parseModuleMessage(JSON.stringify({ ...rollResult, rolls: [{ formula, total: 25, dice: [] }] })).ok).toBe(false);
  });

  // A 2014 unarmed strike or blowgun does flat damage.
  it.each(['1 + 3', '1[cold] + 3', 'round(7 / 2)', '4[instead of d6]'])('accepts the flat %s', (formula) => {
    expect(parseModuleMessage(JSON.stringify({ ...rollResult, rolls: [{ formula, total: 4, dice: [] }] })).ok).toBe(true);
  });
});

describe('limits', () => {
  const die = { faces: 6, results: [{ result: 1, active: true }] };
  const flat = { formula: '1', total: 1, dice: [] };
  const many = (length: number, item: unknown) => Array.from({ length }, () => item);

  it.each<[string, object, string, (length: number) => unknown, number]>([
    ['token', hello, 'token', (n) => 'x'.repeat(n), LIMITS.token],
    ['world id', hello, 'worldId', (n) => 'x'.repeat(n), LIMITS.name],
    ['Foundry version', hello, 'versions.foundry', (n) => 'x'.repeat(n), LIMITS.version],
    ['system version', hello, 'versions.system', (n) => 'x'.repeat(n), LIMITS.version],
    ['module version', hello, 'versions.module', (n) => 'x'.repeat(n), LIMITS.version],
    ['error', failed, 'error.message', (n) => 'x'.repeat(n), LIMITS.error],
    ['author name', chat, 'author.name', (n) => 'x'.repeat(n), LIMITS.name],
    ['alias', chat, 'speaker.alias', (n) => 'x'.repeat(n), LIMITS.name],
    ['content', chat, 'content', (n) => 'x'.repeat(n), LIMITS.content],
    ['whisper list', chat, 'whisperTo', (n) => many(n, player.userId), LIMITS.whisperTo],
    ['roll list', rollResult, 'rolls', (n) => many(n, flat), LIMITS.rolls],
    ['formula', rollResult, 'rolls.0.formula', (n) => 'x'.repeat(n), LIMITS.formula],
    ['dice list', rollResult, 'rolls.0.dice', (n) => many(n, die), LIMITS.dice],
    ['results of a die', rollResult, 'rolls.0.dice.0.results', (n) => many(n, die.results[0]), LIMITS.results],
  ])('bound the %s', (_name, message, path, make, limit) => {
    expect(parseModuleMessage(change(message, path, make(limit))).ok).toBe(true);
    expect(parseModuleMessage(change(message, path, make(limit + 1))).ok).toBe(false);
  });

  it('bound a command name', () => {
    expect(parseServiceMessage(change(post, 'name', 'x'.repeat(LIMITS.name))).ok).toBe(true);
    expect(parseServiceMessage(change(post, 'name', 'x'.repeat(LIMITS.name + 1))).ok).toBe(false);
  });

  it('let the longest chat through the socket, whatever its characters', () => {
    // A control character takes six bytes in JSON, the most any character needs. The text is ASCII, so length is bytes.
    const longest = change(chat, 'content', '\u0001'.repeat(LIMITS.content));
    expect(parseModuleMessage(longest).ok).toBe(true);
    expect(longest.length).toBeLessThan(MAX_PAYLOAD_BYTES);
  });

  it('keep an error short however much is wrong', () => {
    const result = parseModuleMessage(change(rollResult, 'rolls', many(LIMITS.rolls, { ['k'.repeat(5000)]: 1 })));
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result).length).toBeLessThan(LIMITS.error);
  });
});

describe('unknown keys', () => {
  it.each<[string, object, string[]]>([
    ['hello', hello, ['', 'versions']],
    ['pong', pong, ['']],
    ['success', succeeded, ['']],
    ['failure', failed, ['', 'error']],
    ['chat', chat, ['', 'author', 'speaker', 'speaker.actor']],
    ['roll', rollResult, ['', 'author', 'actor', 'rolls.0', 'rolls.0.dice.0', 'rolls.0.dice.0.results.0']],
  ])('are rejected in a %s', (_name, message, places) => {
    for (const place of places) {
      const at = place.split('.').filter(Boolean).reduce((value, key) => (value as Record<string, object>)[key] ?? {}, message);
      const raw = place ? change(message, place, { ...at, extra: 1 }) : JSON.stringify({ ...message, extra: 1 });
      expect(parseModuleMessage(raw), place).toEqual({ ok: false, error: expect.stringContaining('extra') });
    }
  });

  it.each([
    ['welcome', welcome],
    ['refusal', refused],
    ['ping', ping],
    ['command', post],
  ])('are rejected in a %s', (_name, message) => {
    expect(parseServiceMessage(JSON.stringify(message)).ok).toBe(true);
    expect(parseServiceMessage(JSON.stringify({ ...message, extra: 1 })).ok).toBe(false);
  });

  it('are rejected when called __proto__', () => {
    expect(parseServiceMessage('{"type":"ping","seq":1,"__proto__":{"seq":2}}').ok).toBe(false);
  });
});

describe('request ids', () => {
  const accepts = (id: string) => [
    parseServiceMessage(change(post, 'id', id)).ok,
    parseModuleMessage(change(succeeded, 'id', id)).ok,
    parseModuleMessage(change(failed, 'id', id)).ok,
    parseModuleMessage(change(rollResult, 'requestId', id)).ok,
  ];

  it.each(['toolu_01AbC', '3f0c2f6e-9a53-4f0e-8f0e-0a3f6f1f2b11', 'x'.repeat(128)])('may be %s', (id) => {
    expect(accepts(id)).toEqual([true, true, true, true]);
  });

  // The module keeps results by id, so an id must not collide with what every object already has.
  it.each(['', 'x'.repeat(129), 'a b', 'a.b', 'a\n', 'é', '__proto__', 'constructor', 'toString', '__defineGetter__'])(
    'may not be %j',
    (id) => {
      expect(accepts(id)).toEqual([false, false, false, false]);
    },
  );
});
