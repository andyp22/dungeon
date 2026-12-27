import { LIMITS } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXECUTE_TIMEOUT_MS, createCommandRunner } from './commands';
import { fakeFoundry, memoryStore } from './fakes';

const postChat = (id = 'c1', text = 'Hello') => ({ type: 'command' as const, id, name: 'post_chat', args: { text } });
const applied = (id = 'c1', messageId = 'posted0000000001') => ({ type: 'command-result', id, ok: true, data: { messageId } });

let foundry: ReturnType<typeof fakeFoundry>;
let store: ReturnType<typeof memoryStore>;
let run: ReturnType<typeof createCommandRunner>;
beforeEach(() => {
  foundry = fakeFoundry();
  store = memoryStore();
  run = createCommandRunner(foundry, store);
});
afterEach(() => vi.useRealTimers());

describe('running a command', () => {
  it('posts chat and gives the message id', async () => {
    expect(await run(postChat())).toEqual(applied());
    expect(foundry.posted).toEqual(['Hello']);
  });

  it('whispers when the command names recipients', async () => {
    await run({ ...postChat(), args: { text: 'Psst', to: ['player0000000001'] } });
    expect(foundry.postChat).toHaveBeenLastCalledWith('Psst', ['player0000000001']);
    await run(postChat('c2'));
    expect(foundry.postChat).toHaveBeenLastCalledWith('Hello', []);
  });

  it('answers a repeat with the stored result', async () => {
    await run(postChat());
    expect(await run(postChat())).toEqual(applied());
    expect(foundry.posted).toHaveLength(1);
  });

  it('answers a repeat after a page reload or a keeper restart', async () => {
    await run(postChat());
    expect(await createCommandRunner(foundry, store)(postChat())).toEqual(applied());
    expect(foundry.posted).toHaveLength(1);
  });

  it('applies a command once when the repeat comes before the first is done', async () => {
    expect(await Promise.all([run(postChat()), run(postChat())])).toEqual([applied(), applied()]);
    expect(foundry.posted).toHaveLength(1);
  });

  it('runs commands one at a time, in order', async () => {
    let finish = () => {};
    foundry.postChat.mockImplementationOnce(async (text) => {
      await new Promise<void>((resolve) => (finish = resolve));
      foundry.posted.push(text);
      return 'posted0000000001';
    });
    const both = Promise.all([run(postChat('c1', 'first')), run(postChat('c2', 'second'))]);
    await vi.waitFor(() => expect(foundry.postChat).toHaveBeenCalled());
    finish();
    await both;
    expect(foundry.posted).toEqual(['first', 'second']);
  });
});

describe('a command that does not succeed', () => {
  it('is refused when it is malformed, and may be sent again corrected', async () => {
    expect(await run({ ...postChat(), args: {} })).toMatchObject({ ok: false, error: { code: 'rejected' } });
    expect(await run(postChat())).toEqual(applied());
  });

  it('is refused while Foundry is disconnected, and runs when sent again', async () => {
    foundry.online = false;
    expect(await run(postChat())).toMatchObject({ ok: false, error: { code: 'rejected' } });
    foundry.online = true;
    expect(await run(postChat())).toEqual(applied());
  });

  it('is refused when its id cannot be recorded, as a repeat would then apply twice', async () => {
    store.putCommand.mockRejectedValueOnce(new Error('disk full'));
    expect(await run(postChat())).toMatchObject({ ok: false, error: { code: 'rejected', message: /disk full/ } });
    expect(foundry.posted).toEqual([]);
  });

  it('is reported as failed when Foundry throws, and is not run again', async () => {
    foundry.postChat.mockRejectedValueOnce(new Error('x'.repeat(LIMITS.error * 2)));
    const result = await run(postChat());
    if (result.ok) throw new Error('expected a failure');
    expect(result.error.code).toBe('failed');
    expect(result.error.message.length).toBeLessThanOrEqual(LIMITS.error);
    expect(await run(postChat())).toEqual(result);
    expect(foundry.postChat).toHaveBeenCalledTimes(1);
  });

  it('is reported as failed when the page died half way, and is not run again', async () => {
    store.commands.set('c1', { state: 'started' });
    expect(await run(postChat())).toMatchObject({ ok: false, error: { code: 'failed', message: /interrupted/ } });
    expect(foundry.posted).toEqual([]);
  });

  it('is reported as failed when Foundry never answers, and does not block the next one', async () => {
    vi.useFakeTimers();
    foundry.postChat.mockImplementationOnce(() => new Promise(() => {}));
    const first = run(postChat());
    const second = run(postChat('c2'));
    await vi.advanceTimersByTimeAsync(EXECUTE_TIMEOUT_MS);
    expect(await first).toMatchObject({ ok: false, error: { code: 'failed' } });
    expect(await second).toEqual(applied('c2'));
  });

  it('still reports success when only the result could not be recorded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store.putCommand.mockResolvedValueOnce().mockRejectedValueOnce(new Error('disk full'));
    expect(await run(postChat())).toEqual(applied());
  });
});
