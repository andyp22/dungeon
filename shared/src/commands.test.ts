import { describe, expect, it } from 'vitest';
import { LIMITS, parseCommand, parseCommandData, parseModuleMessage } from './index';

const envelope = (name: string, args: unknown) => ({ type: 'command' as const, id: 'c1', name, args });

describe('parseCommand', () => {
  it('returns the typed command', () => {
    expect(parseCommand(envelope('post_chat', { text: 'Hello' }))).toEqual({
      ok: true,
      command: { id: 'c1', name: 'post_chat', args: { text: 'Hello' } },
    });
  });

  it('takes the recipients of a whisper', () => {
    const args = { text: 'Psst', to: ['player0000000001'] };
    expect(parseCommand(envelope('post_chat', args))).toMatchObject({ ok: true, command: { args } });
  });

  it.each([
    // Foundry shows a message without recipients to everyone.
    ['an empty list of recipients', 'post_chat', { text: 'Psst', to: [] }, 'to'],
    ['a recipient that is not a user id', 'post_chat', { text: 'Psst', to: ['Ann'] }, 'to'],
    ['bad arguments', 'post_chat', { text: '' }, 'text'],
    ['missing arguments', 'post_chat', undefined, 'post_chat'],
    ['an unknown argument', 'post_chat', { text: 'Hello', whisper: true }, 'whisper'],
    ['an unknown command', 'run_script', {}, 'run_script'],
    ['a name inherited from Object', 'toString', {}, 'toString'],
    ['the name __proto__', '__proto__', {}, '__proto__'],
    ['text that is too long', 'post_chat', { text: 'x'.repeat(LIMITS.content + 1) }, 'text'],
  ])('answers %s with a result that says nothing changed', (_case, name, args, mentioned) => {
    expect(parseCommand(envelope(name, args))).toEqual({
      ok: false,
      result: {
        type: 'command-result',
        id: 'c1',
        ok: false,
        error: { code: 'rejected', message: expect.stringContaining(mentioned) },
      },
    });
  });
});

describe('a refused command', () => {
  it('echoes only the start of a long name', () => {
    const answer = JSON.stringify(parseCommand(envelope('x'.repeat(LIMITS.name), {})));
    expect(answer).toContain('x'.repeat(64));
    expect(answer).not.toContain('x'.repeat(65));
  });

  it('gives an answer the service accepts, however bad the arguments are', () => {
    const parsed = parseCommand(envelope('post_chat', { ['k'.repeat(LIMITS.error * 2)]: 1 }));
    if (parsed.ok) throw new Error('expected a refusal');
    expect(parseModuleMessage(JSON.stringify(parsed.result))).toEqual({ ok: true, message: parsed.result });
  });
});

describe('parseCommandData', () => {
  it('returns the data the command promises', () => {
    expect(parseCommandData('post_chat', { messageId: 'message000000001' })).toEqual({ messageId: 'message000000001' });
  });

  it('throws on anything else', () => {
    expect(() => parseCommandData('post_chat', { messageId: 'short' })).toThrow(/messageId/);
  });

  it('throws on data nobody promised', () => {
    expect(() => parseCommandData('post_chat', { messageId: 'message000000001', extra: 1 })).toThrow(/extra/);
  });
});
