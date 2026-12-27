import { expect, it, vi } from 'vitest';
import type { GameStore } from '../db/store';
import { createDungeonMaster } from './dungeon-master';
import { createFakeProvider } from './providers/fake';

const GAME = { worldId: 'my-world', userId: 'dmUser0000000001' };

// The rest is tested with the real database, in service/test/dungeon-master.test.ts.
it.each(Array.from({ length: 8 }, (_, i) => i))('looks again when woken %i steps after it found nothing to do', async (steps) => {
  const openTurn = vi.fn(async () => {
    if (openTurn.mock.calls.length === 1) {
      void (async () => {
        for (let i = 0; i < steps; i++) await Promise.resolve();
        dm.wake(GAME);
      })();
    }
    return Promise.resolve(null);
  });
  const dm = createDungeonMaster({
    storeFor: () => ({ openTurn }) as unknown as GameStore,
    provider: createFakeProvider(),
    model: 'm',
    execute: vi.fn(),
    log: vi.fn(),
  });
  dm.wake(GAME);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(openTurn).toHaveBeenCalledTimes(2);
  await dm.stop();
});

it('looks again when woken while it is looking', async () => {
  let found: (turn: null) => void = () => {};
  const openTurn = vi.fn(() => new Promise<null>((resolve) => { found = resolve; }));
  const dm = createDungeonMaster({
    storeFor: () => ({ openTurn }) as unknown as GameStore,
    provider: createFakeProvider(),
    model: 'm',
    execute: vi.fn(),
    log: vi.fn(),
  });
  dm.wake(GAME);
  // A message is stored after the database has looked, and before the loop hears that there was none.
  dm.wake(GAME);
  found(null);
  await vi.waitFor(() => expect(openTurn).toHaveBeenCalledTimes(2));
  found(null);
  await dm.stop();
});
