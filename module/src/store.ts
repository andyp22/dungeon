import type { CommandResult } from '@dungeon/shared';

/** `started` without a result means the page died, or lost Foundry, while the command ran. */
export type StoredCommand = { state: 'started' } | { state: 'done'; result: CommandResult };

export interface Store {
  getCommand(id: string): Promise<StoredCommand | undefined>;
  putCommand(id: string, command: StoredCommand): Promise<void>;
  /**
   * Chat messages that need no forwarding any more. The first time in a world, `existing` (the chat
   * log from before the DM came) is recorded as handled. The same goes for `actions`, the rolls and
   * cards of players, which earlier versions of the module did not pass on.
   */
  handledMessages(existing: string[], actions?: string[]): Promise<Set<string>>;
  addHandledMessage(id: string): Promise<void>;
}

const COMMANDS = 'commands';
const MESSAGES = 'handled-messages';
const META = 'meta';

const settled = <Result>(request: IDBRequest<Result>) =>
  new Promise<Result>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });

/**
 * Keeps the record in IndexedDB, in the DM's own browser profile. Anything in the Foundry world
 * would be sent to every player. One database per world and user.
 */
export async function openStore(browser: IDBFactory, worldId: string, userId: string): Promise<Store> {
  const opening = browser.open(`claude-dungeon-master/${worldId}/${userId}`, 1);
  opening.onupgradeneeded = () => {
    for (const name of [COMMANDS, MESSAGES, META]) opening.result.createObjectStore(name);
  };
  const database = await settled(opening);

  /** Resolves once the changes are on disk, so they survive the browser being killed. */
  const write = (stores: string[], change: (transaction: IDBTransaction) => void) =>
    new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(stores, 'readwrite', { durability: 'strict' });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
      change(transaction);
    });
  const read = (store: string) => database.transaction(store).objectStore(store);

  return {
    getCommand: (id) => settled(read(COMMANDS).get(id) as IDBRequest<StoredCommand | undefined>),
    putCommand: (id, command) => write([COMMANDS], (tx) => void tx.objectStore(COMMANDS).put(command, id)),
    async handledMessages(existing, actions) {
      if (!(await settled(read(META).get('started')))) {
        await write([META, MESSAGES], (tx) => {
          tx.objectStore(META).put(true, 'started');
          for (const id of existing) tx.objectStore(MESSAGES).put(true, id);
        });
      }
      if (actions && !(await settled(read(META).get('actions')))) {
        await write([META, MESSAGES], (tx) => {
          tx.objectStore(META).put(true, 'actions');
          for (const id of actions) tx.objectStore(MESSAGES).put(true, id);
        });
      }
      return new Set((await settled(read(MESSAGES).getAllKeys())) as string[]);
    },
    addHandledMessage: (id) => write([MESSAGES], (tx) => void tx.objectStore(MESSAGES).put(true, id)),
  };
}
