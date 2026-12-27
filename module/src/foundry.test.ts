import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toRollResult } from './chat';
import { currentFoundry } from './foundry';

const DM = 'dmUser0000000001';
const PLAYER = { id: 'player0000000001', name: 'Ann', isGM: false };
const ACTOR = { id: 'actor00000000001', testUserPermission: () => true };
const dice = (results: unknown) => ({ formula: '1d20', total: 7, dice: [{ faces: 20, results }] });
const message = (id: string, changes: object = {}) => ({
  id, author: PLAYER, alias: 'Tordek', speaker: { actor: ACTOR.id }, content: 'Hello', whisper: [], type: 'base', style: 1, rolls: [], sound: null, flags: {}, ...changes,
});
/** A message by which a player says to answer a roll request. */
const answer = (id: string, rolls: unknown) => message(id, { style: 0, rolls, flags: { 'claude-dungeon-master': { rollResult: 'r1' } } });

let messages: object[];
beforeEach(() => {
  messages = [];
  vi.stubGlobal('Hooks', { on: vi.fn() });
  vi.stubGlobal('CONFIG', { sounds: { notification: 'n' } });
  vi.stubGlobal('game', {
    version: '13.351', world: { id: 'w' }, system: { version: '5.2.5' }, modules: new Map(), user: { id: DM }, socket: { connected: true },
    actors: new Map([[ACTOR.id, ACTOR]]), messages,
  });
});
afterEach(() => vi.unstubAllGlobals());

// The player's client writes the dice, and Foundry keeps whatever it finds there.
it.each([
  ['a die result that is nothing', [dice([null])]],
  ['a die result that is a word', [dice(['x'])]],
  ['results that are no list', [dice(null)]],
  ['a term that is nothing', [{ formula: '1d20', total: 7, dice: [null] }]],
  ['dice that are no list', [{ formula: '1d20', total: 7 }]],
  ['a roll that is nothing', [null]],
  ['a roll that breaks when it is read', [{ formula: '1d20', total: 7, get dice() { throw new Error('bad term'); } }]],
  ['no list of rolls', undefined],
])('%s is no roll, and holds up nothing else', (_case, rolls) => {
  messages.push(message('before0000000001'), answer('bad0000000000001', rolls), answer('good000000000001', [dice([{ result: 7, active: true }])]), message('after00000000001'));
  const log = currentFoundry().chatLog();
  const byId = (id: string) => log.find((entry) => entry.id === id);
  expect(byId('before0000000001')?.typed).toBe(true);
  expect(byId('after00000000001')?.typed).toBe(true);
  const bad = byId('bad0000000000001');
  expect(bad && toRollResult(bad, DM)).toBeFalsy();
  const good = byId('good000000000001');
  expect(good && toRollResult(good, DM)?.rolls[0]?.total).toBe(7);
});

it('leaves out a message that cannot be read at all', () => {
  messages.push(message('bad0000000000001', { speaker: null }), message('after00000000001'));
  expect(currentFoundry().chatLog().map(({ id }) => id)).toEqual(['after00000000001']);
});
