import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '../db/client';
import { runImport } from './run';
import { testPdf, textPdf } from './test-pdf';

const DATABASE_URL = 'postgres://u:hunter2@127.0.0.1:5434/d';

let root: string;
let folder: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dungeon-import-'));
  folder = join(root, 'SECRET-folder');
  mkdirSync(folder);
});
afterEach(() => rmSync(root, { recursive: true }));

const put = (name: string, data: Uint8Array | string) => writeFileSync(join(folder, name), data);

/** Runs with a database that refuses to store, as `refuses` says. */
async function run(argv: string[], { refuses, env = { DATABASE_URL } }: { refuses?: Error; env?: Record<string, string> } = {}) {
  const printed: string[] = [];
  const transaction = vi.fn(() => Promise.reject(refuses ?? new Error('nothing should be stored')));
  const close = vi.fn(() => Promise.resolve());
  const code = await runImport({
    argv,
    env,
    cwd: root,
    open: () => Promise.resolve({ db: { transaction } as unknown as Database, close }),
    log: (line) => printed.push(line),
    fail: (line) => printed.push(line),
  });
  const said = printed.join('\n');
  expect(said).not.toMatch(/SECRET|hunter2/);
  return { code, said, stored: transaction.mock.calls.length, closed: close.mock.calls.length };
}

describe('runImport', () => {
  it.each([[[]], [['a', 'b', 'c']]])('says how it is used, given %j', async (argv) => {
    expect(await run(argv)).toMatchObject({ code: 1, stored: 0, said: expect.stringContaining('npm run adventure:import -- <folder> [name]') });
  });

  it('stores nothing when one file cannot be read, and names it by number', async () => {
    put('SECRET-a.pdf', textPdf('SECRET', 1));
    put('SECRET-b.pdf', 'SECRET words that are no PDF');
    expect(await run([folder])).toMatchObject({
      code: 1,
      stored: 0,
      closed: 1,
      said: 'File 2 of 2 could not be read (InvalidPDFException).\nNothing was changed.',
    });
  });

  it.each([
    ['there is no PDF', () => put('notes.txt', 'SECRET'), 'No PDF files in that folder. Nothing was changed.'],
    ['no PDF has text', () => put('SECRET.pdf', testPdf([[]])), 'None of the PDF files has text. Nothing was changed.'],
  ])('stores nothing when %s', async (_case, fill, said) => {
    fill();
    expect(await run([folder])).toMatchObject({ code: 1, stored: 0, said });
  });

  it('says of a folder that cannot be read only why', async () => {
    expect(await run([join(folder, 'SECRET-missing')])).toMatchObject({ code: 1, said: 'The folder could not be read (ENOENT). Nothing was changed.' });
  });

  it('finds a folder from where npm was called', async () => {
    mkdirSync(join(root, 'sub'));
    const env = { DATABASE_URL, INIT_CWD: join(root, 'sub') };
    expect(await run(['.'], { env })).toMatchObject({ said: expect.stringContaining('No PDF files') });
    expect(await run(['../SECRET-missing'], { env })).toMatchObject({ said: expect.stringContaining('ENOENT') });
  });

  it('says of a refused query only its code, not the text it quotes', async () => {
    put('tale.pdf', textPdf('Tale', 1));
    const cause = Object.assign(new Error('invalid value "SECRET"'), { code: '22021' });
    expect(await run([folder], { refuses: new DrizzleQueryError('insert SECRET', ['SECRET'], cause) })).toMatchObject({
      code: 1,
      closed: 1,
      said: 'The adventure could not be stored (22021). Nothing was changed.',
    });
  });

  it('says which variable is wrong without its value', async () => {
    expect(await run([folder], { env: { DATABASE_URL: 'mysql://u:hunter2@x/d' } })).toMatchObject({
      code: 1,
      said: expect.stringContaining('DATABASE_URL'),
    });
  });
});
