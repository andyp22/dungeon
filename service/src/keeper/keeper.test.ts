import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_RETRY_MS, SILENCE_MS, type Session, runKeeper } from './keeper';

/** A signed-in browser whose page can be made to die. */
function fakeSession() {
  const { promise: gone, resolve: die } = Promise.withResolvers<string>();
  return { gone, die, close: vi.fn(() => Promise.resolve()) } satisfies Session & { die: unknown };
}

const signIn = vi.fn<() => Promise<Session>>();
const log = vi.fn();
let sessions: ReturnType<typeof fakeSession>[];
let healthyAt: number;
let healthy: boolean;
let blocked: string | null;
let stop: AbortController;
let running: Promise<void>;

const pass = async (ms: number) => {
  for (let i = 0; i < ms; i += 1000) {
    if (healthy) healthyAt = Date.now();
    await vi.advanceTimersByTimeAsync(1000);
  }
};
const start = () => {
  running = runKeeper({ signIn, lastHealthyAt: () => healthyAt, blocked: () => blocked, log, signal: stop.signal });
};
const logged = (text: RegExp) => log.mock.calls.filter(([line]) => text.test(String(line))).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  sessions = [];
  healthy = true;
  healthyAt = 0;
  blocked = null;
  stop = new AbortController();
  signIn.mockReset().mockImplementation(() => {
    const session = fakeSession();
    sessions.push(session);
    return Promise.resolve(session);
  });
});
afterEach(async () => {
  stop.abort();
  await running;
  vi.useRealTimers();
});

describe('the keeper', () => {
  it('signs in once and stays while the module answers', async () => {
    start();
    await pass(10 * 60_000);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(sessions[0]?.close).not.toHaveBeenCalled();
  });

  it('signs in again when the heartbeat stops', async () => {
    start();
    await pass(60_000);
    healthy = false;
    await pass(SILENCE_MS - 2000);
    expect(signIn).toHaveBeenCalledTimes(1);
    await pass(10_000);
    expect(sessions[0]?.close).toHaveBeenCalledOnce();
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('gives a new sign-in the whole time to connect', async () => {
    healthy = false;
    start();
    await pass(SILENCE_MS - 2000);
    expect(signIn).toHaveBeenCalledTimes(1);
    await pass(10_000);
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(logged(/did not connect/)).toBe(1);
  });

  it('signs in again at once when the page dies', async () => {
    start();
    await pass(60_000);
    sessions[0]?.die('the page crashed');
    await pass(3000);
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(sessions[0]?.close).toHaveBeenCalledOnce();
    expect(logged(/the page crashed/)).toBe(1);
  });

  it('closes the old browser before it signs in again', async () => {
    start();
    await pass(5000);
    const closing = Promise.withResolvers<void>();
    sessions[0]?.close.mockReturnValueOnce(closing.promise);
    sessions[0]?.die('gone');
    await pass(10_000);
    expect(signIn).toHaveBeenCalledTimes(1);
    closing.resolve();
    await pass(3000);
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('keeps trying while Foundry is away, more slowly, and says why once', async () => {
    signIn.mockRejectedValue(new Error('Foundry does not answer'));
    start();
    await pass(10 * MAX_RETRY_MS);
    const tries = signIn.mock.calls.length;
    expect(tries).toBeGreaterThan(5);
    await pass(MAX_RETRY_MS);
    expect(signIn).toHaveBeenCalledTimes(tries + 1);
    expect(logged(/Foundry does not answer/)).toBe(1);

    signIn.mockRejectedValue(new Error('no world is running'));
    await pass(MAX_RETRY_MS);
    expect(logged(/no world is running/)).toBe(1);

    signIn.mockImplementation(() => Promise.resolve(fakeSession()));
    await pass(MAX_RETRY_MS);
    expect(logged(/signed in/i)).toBe(1);
  });

  it('goes on when the old browser does not close cleanly', async () => {
    start();
    await pass(5000);
    sessions[0]?.close.mockRejectedValueOnce(new Error('already closed'));
    sessions[0]?.die('gone');
    await pass(5000);
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it('gives up at once, saying why, when only the user can fix it', async () => {
    healthy = false;
    start();
    await pass(2000);
    blocked = 'Run npm run module:install';
    await pass(2000);
    expect(sessions[0]?.close).toHaveBeenCalledOnce();
    await running;
    await pass(MAX_RETRY_MS * 5);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(logged(/Run npm run module:install/)).toBe(1);
    expect(logged(/did not connect/)).toBe(0);
  });

  it('stops when told, and closes the browser', async () => {
    start();
    await pass(5000);
    stop.abort();
    await running;
    expect(sessions[0]?.close).toHaveBeenCalledOnce();
    await pass(MAX_RETRY_MS * 2);
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('closes a browser that was signing in when told to stop', async () => {
    const slow = Promise.withResolvers<Session>();
    signIn.mockReturnValueOnce(slow.promise);
    start();
    await pass(1000);
    stop.abort();
    const session = fakeSession();
    slow.resolve(session);
    await running;
    expect(session.close).toHaveBeenCalledOnce();
  });
});
