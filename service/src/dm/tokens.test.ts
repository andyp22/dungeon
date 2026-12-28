import { describe, expect, it, vi } from 'vitest';
import { createTokenLog } from './tokens';

const usage = (n: number, model = 'some-model') => ({ model, inputTokens: n, outputTokens: n * 10, cacheReadTokens: n * 1_000, cacheWriteTokens: n * 100 });

describe('the count of tokens', () => {
  it('says what one run used, with its tool calls, and what all have used since the start', () => {
    const log = vi.fn();
    const tokens = createTokenLog(log);
    const first = tokens.run('play');
    first.call();
    first.call();
    first.add(usage(1));
    expect(log).not.toHaveBeenCalled();
    first.done();
    const second = tokens.run('summary');
    second.add(usage(2));
    second.done();

    expect(log.mock.calls.flat()).toEqual([
      'Tokens for play (some-model, 2 tool calls): 1 input, 10 output, 1,000 cache read, 100 cache write',
      'Tokens since the start: 1 input, 10 output, 1,000 cache read, 100 cache write',
      'Tokens for summary (some-model, 0 tool calls): 2 input, 20 output, 2,000 cache read, 200 cache write',
      'Tokens since the start: 3 input, 30 output, 3,000 cache read, 300 cache write',
    ]);
  });

  it('adds up what each model used, and keeps the models apart', () => {
    const log = vi.fn();
    const run = createTokenLog(log).run('play');
    for (const used of [usage(1), usage(2), usage(4, 'other-model')]) run.add(used);
    run.done();
    expect(log.mock.calls.flat()).toEqual([
      expect.stringContaining('(some-model, 0 tool calls): 3 input'),
      expect.stringContaining('(other-model, 0 tool calls): 4 input'),
      expect.stringContaining('since the start: 7 input'),
    ]);
  });

  it('says nothing of a run that used nothing', () => {
    const log = vi.fn();
    createTokenLog(log).run('play').done();
    expect(log).not.toHaveBeenCalled();
  });

  // A model that was called off may say what it used after the run is over.
  it('counts what is told late', () => {
    const log = vi.fn();
    const run = createTokenLog(log).run('play');
    run.done();
    run.add(usage(1));
    expect(log.mock.calls.flat()).toEqual([expect.stringContaining('(some-model'), expect.stringContaining('since the start: 1 input')]);
  });
});
