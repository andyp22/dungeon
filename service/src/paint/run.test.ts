import { describe, expect, it, vi } from 'vitest';
import type { Database } from '../db/client';
import { folder } from '../maps/fixtures';
import { runPaint } from './run';

const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1:5434/dungeon' };

/** Runs the command on a database whose queries fail as given. */
async function run({ argv = ['status'], source = env, query = (): unknown => [], opening }: {
  argv?: string[];
  source?: Record<string, string | undefined>;
  query?: () => unknown;
  opening?: Error;
}) {
  const said: string[] = [];
  const failed: string[] = [];
  const close = vi.fn(() => Promise.resolve());
  const db = { selectDistinct: () => ({ from: () => ({ orderBy: () => Promise.resolve().then(query) }) }) } as unknown as Database;
  const code = await runPaint({
    argv,
    env: source,
    artDir: folder(),
    listDir: folder(),
    open: () => (opening ? Promise.reject(opening) : Promise.resolve({ db, close })),
    log: (line) => said.push(line),
    fail: (line) => failed.push(line),
  });
  return { code, said: said.join('\n'), failed: failed.join('\n'), close };
}

describe('the painting command as it is run', () => {
  it('succeeds and closes the database', async () => {
    const { code, said, failed, close } = await run({});
    expect([code, failed]).toEqual([0, '']);
    expect(said).toMatch(/nothing to paint/i);
    expect(close).toHaveBeenCalled();
  });

  it.each([
    ['an error that quotes what it was given', new Error('duplicate key SECRET ford'), 'The command failed (Error).'],
    ['one with a code', Object.assign(new TypeError('SECRET'), { code: '23505' }), 'The command failed (23505).'],
    ['something that is no error', 'SECRET', 'The command failed (unknown).'],
  ])('says only the kind of %s', async (_case, thrown, message) => {
    const { code, said, failed, close } = await run({ query: () => { throw thrown as Error; } });
    expect([code, failed]).toEqual([1, message]);
    expect(said).not.toContain('SECRET');
    expect(close).toHaveBeenCalled();
  });

  it('passes on its own refusals', async () => {
    const { code, failed } = await run({ argv: ['bogus'] });
    expect(code).toBe(1);
    expect(failed).toMatch(/^Usage/);
  });

  it('says what is wrong with the settings, and why the database cannot be opened', async () => {
    expect((await run({ source: {} })).failed).toMatch(/DATABASE_URL/);
    expect(await run({ opening: new Error('The database does not answer.') })).toMatchObject({ code: 1, failed: 'The database does not answer.' });
  });
});
