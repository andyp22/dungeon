import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { openStore } from './store';

const RESULT = { type: 'command-result', id: 'c1', ok: true, data: { messageId: 'posted0000000001' } } as const;

let browser: IDBFactory;
beforeEach(() => {
  browser = new IDBFactory();
});
const open = (worldId = 'world', userId = 'dmUser0000000001') => openStore(browser, worldId, userId);

describe('the record in the browser of the DM', () => {
  it('keeps commands after the page is loaded again', async () => {
    const before = await open();
    await before.putCommand('c1', { state: 'started' });
    await before.putCommand('c1', { state: 'done', result: RESULT });
    await before.putCommand('c2', { state: 'started' });

    const after = await open();
    expect(await after.getCommand('c1')).toEqual({ state: 'done', result: RESULT });
    expect(await after.getCommand('c2')).toEqual({ state: 'started' });
    expect(await after.getCommand('c3')).toBeUndefined();
  });

  it('counts what was in the chat log before the DM first came as handled, and nothing after', async () => {
    expect(await (await open()).handledMessages(['old'])).toEqual(new Set(['old']));
    const later = await open();
    expect(await later.handledMessages(['old', 'typed-while-away'])).toEqual(new Set(['old']));
    await later.addHandledMessage('typed-while-away');
    expect(await (await open()).handledMessages([])).toEqual(new Set(['old', 'typed-while-away']));
  });

  it('counts the rolls and cards from before they were passed on as handled, once', async () => {
    await (await open()).handledMessages(['old']);
    // A newer version passes on more kinds of messages.
    expect(await (await open()).handledMessages(['old', 'typed'], ['roll'])).toEqual(new Set(['old', 'roll']));
    expect(await (await open()).handledMessages([], ['later'])).toEqual(new Set(['old', 'roll']));
  });

  it('does the same for an empty chat log', async () => {
    await (await open()).handledMessages([]);
    expect(await (await open()).handledMessages(['typed-while-away'])).toEqual(new Set());
  });

  it('is separate for each world and user', async () => {
    const store = await open();
    await store.putCommand('c1', { state: 'started' });
    await store.handledMessages(['old']);
    for (const other of [await open('other'), await open('world', 'dmUser0000000002')]) {
      expect(await other.getCommand('c1')).toBeUndefined();
      expect(await other.handledMessages([])).toEqual(new Set());
    }
  });
});
