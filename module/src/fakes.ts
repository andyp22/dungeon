import type { ActionEvent } from '@dungeon/shared';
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
    postRollRequest: vi.fn<Foundry['postRollRequest']>(() => Promise.resolve({ name: 'Tordek', asked: ['player0000000001'] })),
    remindRoll: vi.fn<Foundry['remindRoll']>(() => Promise.resolve({ posted: true })),
    closeRollRequest: vi.fn<Foundry['closeRollRequest']>(() => Promise.resolve({ found: true })),
    rollDice: vi.fn<Foundry['rollDice']>(() => Promise.resolve({ roll: { formula: '1d20', total: 7, dice: [{ faces: 20, results: [{ result: 7, active: true }] }] } })),
    rollTable: vi.fn<Foundry['rollTable']>(() => Promise.resolve({ name: 'Weather', total: 3, text: 'Rain' })),
    fight: vi.fn<Foundry['fight']>(() => null),
    quietSeconds: vi.fn(() => 8),
    companions: vi.fn((): string[] => []),
    waiting: [] as ActionEvent[],
    waitingActions: () => fake.waiting,
    actionReceived: vi.fn((id: string) => void (fake.waiting = fake.waiting.filter(({ messageId }) => messageId !== id))),
    table: { read: vi.fn<Foundry['table']['read']>(() => Promise.resolve({ found: true } as never)), run: vi.fn<Foundry['table']['run']>(() => Promise.resolve({ found: true })) },
    readCharacters: vi.fn(() => ({ characters: [], leftOut: 0 })),
    changeCharacter: vi.fn<Foundry['changeCharacter']>(() => Promise.resolve({ name: 'Tordek', active: true })),
    library: {
      list: vi.fn(() => ({ compendiums: [], pages: 1 })),
      search: vi.fn(() => Promise.resolve({ hits: [], total: 0, pages: 1 })),
      read: vi.fn(() => Promise.resolve({ entry: 'e', name: 'n', type: 'Item', compendium: 'c', rules: null, text: 't', page: 1, pages: 1 })),
    },
  };
  return fake satisfies Foundry;
}

/** What the DM's browser would have on disk. */
export function memoryStore() {
  const commands = new Map<string, StoredCommand>();
  const handled = new Set<string>();
  let started = false;
  let actionsStarted = false;
  return {
    commands,
    handled,
    getCommand: vi.fn((id: string) => Promise.resolve(commands.get(id))),
    putCommand: vi.fn((id: string, command: StoredCommand) => {
      commands.set(id, command);
      return Promise.resolve();
    }),
    handledMessages: vi.fn((existing: string[], actions?: string[]) => {
      if (!started) for (const id of existing) handled.add(id);
      started = true;
      if (actions && !actionsStarted) {
        actionsStarted = true;
        for (const id of actions) handled.add(id);
      }
      return Promise.resolve(new Set(handled));
    }),
    addHandledMessage: vi.fn((id: string) => {
      handled.add(id);
      return Promise.resolve();
    }),
  } satisfies Store & Record<string, unknown>;
}
