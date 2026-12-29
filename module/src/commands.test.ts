import { LIMITS } from '@dungeon/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXECUTE_TIMEOUT_MS, createCommandRunner } from './commands';
import { fakeFoundry, memoryStore } from './fakes';
import { Rejection } from './rejection';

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
    expect(await run(postChat())).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    foundry.online = true;
    expect(await run(postChat())).toEqual(applied());
  });

  it('is refused when its id cannot be recorded, as a repeat would then apply twice', async () => {
    store.putCommand.mockRejectedValueOnce(new Error('disk full'));
    expect(await run(postChat())).toMatchObject({ ok: false, error: { code: 'unavailable', message: /disk full/ } });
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

describe('a roll request', () => {
  const args = { requestId: 'turn-1-1', actorId: 'actor00000000001', roll: { kind: 'skill' as const, skill: 'prc' as const }, advantage: 'normal' as const };

  it('that was cut off is looked for and finished, as the player may be waiting for it', async () => {
    store.commands.set('c1', { state: 'started' });
    expect(await run({ type: 'command', id: 'c1', name: 'post_roll_request', args })).toMatchObject({ ok: true, data: { name: 'Tordek' } });
    expect(foundry.postRollRequest).toHaveBeenCalledExactlyOnceWith(args);
  });
});

describe('dice', () => {
  it('fall once, and a repeat gets the first result', async () => {
    const command = { type: 'command' as const, id: 'c1', name: 'roll_dice', args: { formula: '1d20' } };
    const first = await run(command);
    foundry.rollDice.mockResolvedValue({ roll: { formula: '1d20', total: 20, dice: [{ faces: 20, results: [{ result: 20, active: true }] }] } });
    expect(await run(command)).toEqual(first);
    expect(foundry.rollDice).toHaveBeenCalledExactlyOnceWith('c1', { formula: '1d20' });
  });
});

describe('a change to a character', () => {
  const command = { type: 'command' as const, id: 'c1', name: 'apply_damage', args: { actorId: 'actor00000000001', parts: [{ amount: 3, type: 'fire' }], magical: false } };

  it('that was cut off is never made again', async () => {
    store.commands.set('c1', { state: 'started' });
    expect(await run(command)).toMatchObject({ ok: false, error: { code: 'failed' } });
    expect(foundry.changeCharacter).not.toHaveBeenCalled();
  });

  it('that cannot be made is rejected, and so is its repeat', async () => {
    foundry.changeCharacter.mockRejectedValueOnce(new Rejection('No such character'));
    const answer = await run(command);
    expect(answer).toMatchObject({ ok: false, error: { code: 'rejected', message: 'No such character' } });
    expect(await run(command)).toEqual(answer);
    expect(foundry.changeCharacter).toHaveBeenCalledOnce();
  });
});

describe('reading', () => {
  it.each([
    ['read_characters', {}],
    ['list_compendiums', { page: 1 }],
    ['search_compendium', { query: 'x', page: 1 }],
    ['read_compendium', { entry: 'Compendium.a.b.Item.c', page: 1 }],
    ['read_scene', {}],
    ['read_creature', { creatureId: 'actor00000000001', page: 1 }],
  ])('%s is done afresh each time and never written down', async (name, args) => {
    for (let i = 0; i < 2; i++) expect(await run({ type: 'command', id: 'c1', name, args })).toMatchObject({ ok: true });
    expect(store.commands.size).toBe(0);
    foundry.online = false;
    expect(await run({ type: 'command', id: 'c1', name, args })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
  });

  it('that breaks says nothing of what was read', async () => {
    foundry.library.read.mockRejectedValueOnce(new Error('Invalid text: The mage is a cat'));
    const answer = await run({ type: 'command', id: 'c1', name: 'read_compendium', args: { entry: 'Compendium.a.b.Item.c', page: 1 } });
    expect(answer).toMatchObject({ ok: false, error: { code: 'failed' } });
    expect(JSON.stringify(answer)).not.toContain('cat');
  });
});

describe('rolling a table', () => {
  const command = { type: 'command' as const, id: 'c1', name: 'roll_table', args: { entry: 'Compendium.a.b.RollTable.c' } };

  it('gives a repeat the same result', async () => {
    const first = await run(command);
    expect(first).toMatchObject({ ok: true, data: { total: 3 } });
    expect(await run(command)).toEqual(first);
    expect(foundry.rollTable).toHaveBeenCalledExactlyOnceWith(command.args);
  });

  it('is rolled after all if it was cut off, as nobody saw the first', async () => {
    store.commands.set('c1', { state: 'started' });
    expect(await run(command)).toMatchObject({ ok: true });
    expect(foundry.rollTable).toHaveBeenCalledOnce();
  });
});

describe('a command of a fight', () => {
  const fightId = 'fight00000000001';
  it.each([
    ['activate_scene', { sceneId: 'scene00000000001' }],
    ['spawn', { entry: 'e', count: 1, disposition: 'hostile', onMap: true }],
    ['create_companion', { entry: 'e' }],
    ['start_combat', { fighters: [{ creatureId: 'actor00000000001' }], surprised: [] }],
    ['next_turn', { fightId, round: 1, combatant: 'combatant0000001' }],
    ['end_combat', { fightId }],
    ['reveal_door', { sceneId: 'scene00000000001', doorId: 'wall000000000001' }],
    ['unlock_door', { sceneId: 'scene00000000001', doorId: 'wall000000000001' }],
    ['reveal_label', { sceneId: 'scene00000000001', labelId: 'label00000000001' }],
    ['remove_monsters', { keep: [] }],
  ])('%s that was cut off is finished, as it can tell what it has done', async (name, args) => {
    store.commands.set('c1', { state: 'started' });
    expect(await run({ type: 'command', id: 'c1', name, args })).toMatchObject({ ok: true });
    expect(foundry.table.run).toHaveBeenCalledExactlyOnceWith({ id: 'c1', name, args });
  });

  it.each([
    ['use_item', { creatureId: 'actor00000000001', item: 'Longsword', targets: [], advantage: 'normal', roll: true }],
    ['move_token', { creatureId: 'actor00000000001', path: [{ col: 0, row: 0 }] }],
    ['roll_for', { creatureId: 'actor00000000001', roll: { kind: 'death' }, advantage: 'normal' }],
  ])('%s that was cut off is not done again', async (name, args) => {
    store.commands.set('c1', { state: 'started' });
    expect(await run({ type: 'command', id: 'c1', name, args })).toMatchObject({ ok: false, error: { code: 'failed' } });
    expect(foundry.table.run).not.toHaveBeenCalled();
  });
});
