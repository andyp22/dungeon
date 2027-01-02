import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { madeBefore, signInFor } from './sign-in';

let folder: string;
beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'sign-in-'))));
afterEach(() => rmSync(folder, { recursive: true }));

describe('who signs in to the world', () => {
  it('has passwords of their own, made once and kept', async () => {
    const first = await signInFor(folder, false);
    expect(first).toMatchObject({ you: { user: 'Mapmaker' }, service: { user: 'Map Service' }, ready: false });
    expect(first.you.password).toMatch(/^[a-z0-9]{12}$/);
    expect(first.service.password).toMatch(/^[a-f0-9]{32,}$/);
    expect(first.names).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(await signInFor(folder, true))).toBe(JSON.stringify(first));
    await first.finished();
    expect(await signInFor(folder, true)).toMatchObject({ ready: true, you: first.you });
    expect(readdirSync(folder)).toEqual(['sign-in.json']);
  });

  it('is set up again in a world that was made anew, with the same passwords', async () => {
    const first = await signInFor(folder, false);
    await first.finished();
    expect(await signInFor(folder, false)).toMatchObject({ ready: false, you: first.you, names: first.names });
  });

  it('is asked for if the world is there and the file is not, or is broken, and nothing is written', async () => {
    await expect(signInFor(folder, true)).rejects.toThrow(/sign-in\.json is missing/);
    expect(readdirSync(folder)).toEqual([]);
    writeFileSync(join(folder, 'sign-in.json'), '{"you":');
    for (const isThere of [true, false]) await expect(signInFor(folder, isThere)).rejects.toThrow(/sign-in\.json cannot be read/);
    expect(readFileSync(join(folder, 'sign-in.json'), 'utf8')).toBe('{"you":');
  });
});

describe('the maps that had a scene', () => {
  it('are remembered, so that one that the user deleted is known, until the world is made anew', async () => {
    const record = await madeBefore(folder, true);
    expect(record.has('a')).toBe(false);
    await record.add(['a', 'b']);
    expect((await madeBefore(folder, true)).has('b')).toBe(true);
    expect((await madeBefore(folder, false)).has('b')).toBe(false);
  });
});
