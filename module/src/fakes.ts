import { vi } from 'vitest';
import type { ChatLogEntry } from './chat';
import type { Foundry } from './foundry';
import type { StoredCommand, Store } from './store';

/** Stands in for Foundry in unit tests. */
export function fakeFoundry() {
  const fake = {
    worldId: 'test-world',
    userId: 'dmUser0000000001',
    versions: { foundry: '13.351', system: '5.2.5', module: '0.1.0' },
    online: true,
    posted: [] as string[],
    log: [] as ChatLogEntry[],
    connected: () => fake.online,
    chatLog: () => fake.log,
    postChat: vi.fn((...[text]: Parameters<Foundry['postChat']>) => {
      fake.posted.push(text);
      return Promise.resolve(`posted${String(fake.posted.length).padStart(10, '0')}`);
    }),
  };
  return fake satisfies Foundry;
}

/** What the DM's browser would have on disk. */
export function memoryStore() {
  const commands = new Map<string, StoredCommand>();
  const handled = new Set<string>();
  let started = false;
  return {
    commands,
    handled,
    getCommand: vi.fn((id: string) => Promise.resolve(commands.get(id))),
    putCommand: vi.fn((id: string, command: StoredCommand) => {
      commands.set(id, command);
      return Promise.resolve();
    }),
    handledMessages: vi.fn((existing: string[]) => {
      if (!started) for (const id of existing) handled.add(id);
      started = true;
      return Promise.resolve(new Set(handled));
    }),
    addHandledMessage: vi.fn((id: string) => {
      handled.add(id);
      return Promise.resolve();
    }),
  } satisfies Store & Record<string, unknown>;
}
