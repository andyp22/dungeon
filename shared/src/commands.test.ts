import { describe, expect, it } from 'vitest';
import { parseCommand, parseCommandData } from './index';

const envelope = (name: string, args: unknown) => ({ type: 'command' as const, id: 'c1', name, args });

describe('parseCommand', () => {
  it('returns the typed command', () => {
    expect(parseCommand(envelope('post_chat', { text: 'Hello' }))).toEqual({
      ok: true,
      command: { id: 'c1', name: 'post_chat', args: { text: 'Hello' } },
    });
  });

  it.each([
    ['bad arguments', 'post_chat', { text: '' }, 'text'],
    ['missing arguments', 'post_chat', undefined, 'post_chat'],
    ['an unknown argument', 'post_chat', { text: 'Hello', whisper: true }, 'whisper'],
    ['an unknown command', 'run_script', {}, 'run_script'],
    ['a name inherited from Object', 'toString', {}, 'toString'],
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

describe('parseCommandData', () => {
  it('returns the data the command promises', () => {
    expect(parseCommandData('post_chat', { messageId: 'message000000001' })).toEqual({ messageId: 'message000000001' });
  });

  it('throws on anything else', () => {
    expect(() => parseCommandData('post_chat', { messageId: 'short' })).toThrow(/messageId/);
  });
});
