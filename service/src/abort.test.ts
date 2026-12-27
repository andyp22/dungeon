import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeUp, createClock, untilAborted } from './abort';

const never = new Promise<never>(() => {});

it('gives what the work gives', async () => {
  await expect(untilAborted(Promise.resolve(1), new AbortController().signal)).resolves.toBe(1);
  await expect(untilAborted(Promise.reject(new Error('no')), new AbortController().signal)).rejects.toThrow('no');
});

it('does not wait for work that never ends once it is called off', async () => {
  const controller = new AbortController();
  const waiting = untilAborted(never, controller.signal);
  controller.abort(new Error('stop'));
  await expect(waiting).rejects.toThrow('stop');
  await expect(untilAborted(never, controller.signal)).rejects.toThrow('stop');
});

describe('createClock', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('aborts when the time is up', () => {
    const { signal } = createClock(100);
    vi.advanceTimersByTime(99);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.reason).toBeInstanceOf(TimeUp);
  });

  it('stands still while something is waited for, and goes on where it was', async () => {
    const { signal, hold } = createClock(100);
    vi.advanceTimersByTime(60);
    let finish = () => {};
    const held = hold(() => new Promise<void>((resolve) => (finish = resolve)));
    vi.advanceTimersByTime(3_600_000);
    expect(signal.aborted).toBe(false);
    finish();
    await held;
    vi.advanceTimersByTime(39);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
  });

  it('goes on after a wait that failed', async () => {
    const { signal, hold } = createClock(100);
    await expect(hold(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
    vi.advanceTimersByTime(100);
    expect(signal.aborted).toBe(true);
  });

  it('can be put away', () => {
    const { signal, stop } = createClock(100);
    stop();
    vi.advanceTimersByTime(1_000);
    expect(signal.aborted).toBe(false);
  });
});
