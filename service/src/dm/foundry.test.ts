import type { Command, CommandResult } from '@dungeon/shared';
import { beforeEach, expect, it, vi } from 'vitest';
import { createCommander } from './foundry';

const GAME = { worldId: 'w', userId: 'dmUser0000000001' };
const execute = vi.fn<(command: Command) => Promise<CommandResult>>();
const log = vi.fn<(line: string) => void>();
let stop: AbortController;
const send = () =>
  createCommander({ execute, game: GAME, signal: stop.signal, timing: { retryMs: 1, maxRetryMs: 2 }, log })('id-1', 'roll_dice', { formula: '1d20' });
const roll = { formula: '1d20', total: 4, dice: [{ faces: 20, results: [{ result: 4, active: true }] }] };
const refused = (code: 'unavailable' | 'rejected' | 'failed'): CommandResult => ({ type: 'command-result', id: 'id-1', ok: false, error: { code, message: 'no' } });
const done = (data: unknown): CommandResult => ({ type: 'command-result', id: 'id-1', ok: true, data });

beforeEach(() => {
  execute.mockReset();
  log.mockClear();
  stop = new AbortController();
});

it('keeps asking with the same id until there is a definite answer', async () => {
  execute.mockRejectedValueOnce(new Error('No answer in time')).mockResolvedValueOnce(refused('unavailable')).mockResolvedValueOnce(done({ roll }));
  expect(await send()).toEqual({ ok: true, data: { roll } });
  expect(execute.mock.calls.map(([{ id }]) => id)).toEqual(['id-1', 'id-1', 'id-1']);
  expect(log).toHaveBeenCalledOnce();
});

it.each(['rejected', 'failed'] as const)('takes %s for an answer', async (code) => {
  execute.mockResolvedValue(refused(code));
  expect(await send()).toEqual({ ok: false, code, message: 'no' });
  expect(execute).toHaveBeenCalledOnce();
});

it('takes an answer that makes no sense for a command that may have been applied', async () => {
  execute.mockResolvedValue(done({ rolled: 'yes' }));
  expect(await send()).toMatchObject({ ok: false, code: 'failed' });
});

it('ends when the service stops', async () => {
  execute.mockReturnValue(new Promise(() => {}));
  const sent = send();
  stop.abort(new Error('stopping'));
  await expect(sent).rejects.toThrow('stopping');
});
