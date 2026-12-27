import { expect, it } from 'vitest';
import { untilAborted } from './abort';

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
