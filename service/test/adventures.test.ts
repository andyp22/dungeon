import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdventureFile } from '../src/adventure/folder';
import { runImport } from '../src/adventure/run';
import type { Section } from '../src/adventure/sections';
import { testRow as map } from '../src/adventure/test-map';
import { textPdf } from '../src/adventure/test-pdf';
import { loadTestDatabaseUrl } from '../src/config';
import { adventureStore } from '../src/db/adventures';
import { migrateDatabase } from '../src/db/migrate';
import { gameStore } from '../src/db/store';
import type { KnownOfMap } from '../src/maps/book-walls';
import { openEmptyTestDatabase } from './database';

let connection: Awaited<ReturnType<typeof openEmptyTestDatabase>>;
beforeAll(async () => {
  connection = await openEmptyTestDatabase();
  await migrateDatabase(connection.db);
});
afterAll(() => connection.close());
beforeEach(async () => {
  await connection.db.execute(sql`truncate adventures, campaigns cascade`);
});

const section = (title: string, more: Partial<Section> = {}): Section => ({ title, above: [], also: [], page: 1, lastPage: 1, text: `About ${title}.`, ...more });
const file = (path: string, hash: string, sections: Section[], role: AdventureFile['role'] = 'document'): AdventureFile => ({ path, hash, role, pages: sections.length, sections });
const SHOWN = { file: `${'f'.repeat(64)}.webp`, columns: 12.5, rows: 10, feet: 10, crop: [3, 0] as [number, number] };
const store = () => adventureStore(connection.db);
const rows = async (query: ReturnType<typeof sql>) => [...(await connection.db.execute(query))];
const stored = () =>
  rows(sql`select a.name, f.path, f.role, s.number, s.title, s.above, s.also, s.page, s.last_page, s.text
    from adventure_sections s join adventure_files f on f.seq = s.file join adventures a on a.seq = f.adventure
    order by a.name, f.path, s.number`);
const titles = async () => (await stored()).map((row) => [row.name, row.path, row.title].join('/'));
const ids = () => rows(sql`select path, seq from adventure_files order by path`);

describe('adventureStore', () => {
  it('stores the sections of each file in their order', async () => {
    const saved = await store().replace('Tale', [
      file('book.pdf', 'h1', [section('One', { above: ['Part'], also: ['Uno'], page: 3, lastPage: 4 }), section('Two')], 'book'),
      file('more.pdf', 'h2', [section('Extra')]),
    ]);
    expect(saved).toEqual({ replaced: false, unchanged: 0 });
    expect(await stored()).toEqual([
      { name: 'Tale', path: 'book.pdf', role: 'book', number: 1, title: 'One', above: ['Part'], also: ['Uno'], page: 3, last_page: 4, text: 'About One.' },
      { name: 'Tale', path: 'book.pdf', role: 'book', number: 2, title: 'Two', above: [], also: [], page: 1, last_page: 1, text: 'About Two.' },
      { name: 'Tale', path: 'more.pdf', role: 'document', number: 1, title: 'Extra', above: [], also: [], page: 1, last_page: 1, text: 'About Extra.' },
    ]);
  });

  it('replaces an adventure of the same name, and keeps the row of a file that has not changed', async () => {
    await store().replace('Tale', [file('book.pdf', 'h1', [section('Old')], 'book'), file('more.pdf', 'h2', [section('Gone')])]);
    const before = await ids();
    const saved = await store().replace('tale', [file('renamed.pdf', 'h1', [section('New')], 'book'), file('more.pdf', 'h3', [section('Changed')])]);
    expect(saved).toEqual({ replaced: true, unchanged: 1 });
    expect(await titles()).toEqual(['tale/more.pdf/Changed', 'tale/renamed.pdf/New']);
    const after = await ids();
    expect(after[1]).toEqual({ path: 'renamed.pdf', seq: before[0]?.seq });
    expect(after[0]?.seq).not.toBe(before[1]?.seq);
  });

  it('brings the role and the pages of a kept file up to date, so that there is one book', async () => {
    await store().replace('Tale', [file('book.pdf', 'h1', [section('One')], 'book')]);
    await store().replace('Tale', [file('book.pdf', 'h1', [section('One'), section('Two')]), file('longer.pdf', 'h2', [section('A'), section('B'), section('C')], 'book')]);
    expect(await rows(sql`select path, role, pages from adventure_files order by path`)).toEqual([
      { path: 'book.pdf', role: 'document', pages: 2 },
      { path: 'longer.pdf', role: 'book', pages: 3 },
    ]);
  });

  it('leaves another adventure alone', async () => {
    await store().replace('Tale', [file('book.pdf', 'h1', [section('One')], 'book')]);
    await store().replace('Saga', [file('book.pdf', 'h1', [section('Two')], 'book')]);
    await store().replace('Tale', [file('book.pdf', 'h4', [section('Three')], 'book')]);
    expect(await titles()).toEqual(['Saga/book.pdf/Two', 'Tale/book.pdf/Three']);
  });

  it('keeps the old import when the new one cannot be stored', async () => {
    await store().replace('Tale', [file('book.pdf', 'h1', [section('Old')], 'book')]);
    const broken = section('Bad', { page: 1.5 });
    await expect(store().replace('Tale', [file('book.pdf', 'h9', [section('New'), broken], 'book')])).rejects.toThrow();
    expect(await titles()).toEqual(['Tale/book.pdf/Old']);
  });

  it('stores text with characters that Postgres refuses, without them', async () => {
    const bad = 'a\u0000b\ud800c';
    await store().replace(bad, [file('book.pdf', 'h1', [section(bad, { above: [bad], also: [bad], text: `${bad}\nnext` })], 'book')]);
    expect(await stored()).toEqual([expect.objectContaining({ name: 'ab\ufffdc', title: 'ab\ufffdc', above: ['ab\ufffdc'], also: ['ab\ufffdc'], text: 'ab\ufffdc\nnext' })]);
  });

  it('stores more sections than one statement can carry', async () => {
    const many = Array.from({ length: 12_000 }, (_, i) => section(`S${i}`));
    await store().replace('Tale', [file('book.pdf', 'h1', many, 'book')]);
    expect(await rows(sql`select count(*)::int as n from adventure_sections`)).toEqual([{ n: 12_000 }]);
  });
});

describe('the maps of an adventure', () => {
  const started = async (name: string) => {
    await store().replace(name, [file('book.pdf', 'h1', [section('One')], 'book')]);
    return (await store().find(name)) ?? 0;
  };

  it('are found by the name of the adventure, in any mix of capitals, if it was imported', async () => {
    const tale = await started('Tale');
    expect(tale).toBeGreaterThan(0);
    expect(await store().find(' tALE ')).toBe(tale);
    expect(await store().find('Saga')).toBeUndefined();
  });

  it('are kept apart per adventure, and a second reading replaces the first', async () => {
    const [tale, saga] = [await started('Tale'), await started('Saga')];
    const full = map('m1', {
      inPdf: true, used: false, grid: { size: 40.5, x: 3, y: 0.5 }, feet: 10, area: { x: 1, y: 2, width: 3, height: 4 }, clean: true, shown: SHOWN,
      marks: [{ circles: [{ x: 1, y: 2, radius: 3.5 }], rects: [], lines: [] }, { circles: [], rects: [], lines: [] }],
      byHand: { circles: [{ x: 4, y: 5, radius: 6 }], rects: [], lines: [] },
    });
    await store().saveMap(tale, full);
    await store().saveMap(tale, map('m2', { grid: null, feet: null, place: 'a\u0000b\ud800c' }));
    await store().saveMap(saga, map('m1', { shown: SHOWN }));
    await store().saveMap(saga, map('m1', { place: 'Elsewhere still' }));
    expect(await store().maps(tale)).toEqual([full, map('m2', { grid: null, feet: null, place: 'ab\ufffdc' })]);
    expect(await store().maps(saga)).toEqual([map('m1', { place: 'Elsewhere still' })]);
  });

  it('stay when it is imported again, and go with it', async () => {
    const tale = await started('Tale');
    await store().saveMap(tale, map('m1'));
    await store().replace('tale', [file('book.pdf', 'h2', [section('Two')], 'book')]);
    expect(await store().find('Tale')).toBe(tale);
    expect(await store().maps(tale)).toEqual([map('m1')]);
    await connection.db.execute(sql`delete from adventures`);
    expect(await rows(sql`select * from adventure_maps`)).toEqual([]);
  });
});

describe('the adventure of a game', () => {
  const OURS = { worldId: 'w', userId: 'u' };
  const game = (of = OURS) => gameStore(connection.db, of);
  const agreement = { setting: 's', play: 'p', leaveOut: 'nothing', length: 'l', character: 'c', companions: 'none' };
  /** As `start_campaign` does it, in a turn of the game. */
  async function startCampaign(book?: string, of = OURS) {
    const store = game(of);
    await store.addMessage({ messageId: 'm000000000000001', authorId: of.userId, authorName: 'Ann', character: null, fromGm: false, private: false, recap: false, text: 'Yes' });
    const turn = await store.openTurn();
    const what = { ...agreement, ...(book !== undefined && { book }) };
    return store.runStep(turn?.id ?? '', { key: book ?? '-', name: 'start_campaign', input: what }, ({ startCampaign: change }) => change(what));
  }
  const read = async (of = OURS) => (await game(of).bookSections()).map(({ file, number, title }) => `${file}/${number}/${title}`);

  beforeEach(async () => {
    await connection.db.execute(sql`truncate turns, player_messages cascade`);
    await store().replace('Tale', [
      file('a-extra.pdf', 'h2', [section('Extra')]),
      file('book.pdf', 'h1', [section('One', { above: ['Part'], also: ['Uno'], page: 3, lastPage: 4 }), section('Two')], 'book'),
    ]);
    await store().replace('Saga', [file('saga.pdf', 'h3', [section('Elsewhere')], 'book')]);
  });

  it('can be chosen by name among those imported, which a game without a campaign may see', async () => {
    expect(await game().bookNames()).toEqual(['Tale', 'Saga']);
  });

  it('is read through the campaign, the book first, with where each section comes from', async () => {
    expect(await startCampaign(' TALE ')).toBe(true);
    expect(await game().campaign()).toMatchObject({ book: true, planRequested: true });
    expect(await read()).toEqual(['h1/1/One', 'h1/2/Two', 'h2/1/Extra']);
    expect((await game().bookSections())[0]).toEqual({ file: 'h1', role: 'book', number: 1, title: 'One', above: ['Part'], also: ['Uno'], page: 3, lastPage: 4, text: 'About One.' });
  });

  it('is nothing without a campaign, or for one that runs none', async () => {
    expect(await read()).toEqual([]);
    expect(await startCampaign()).toBe(true);
    expect(await game().campaign()).toMatchObject({ book: false });
    expect(await read()).toEqual([]);
  });

  it('must be one that was imported, or no campaign is started', async () => {
    expect(await startCampaign('Nothing')).toBe('unknown book');
    expect(await game().campaign()).toBeNull();
  });

  it('does not replace that of a campaign there is', async () => {
    await startCampaign('Tale');
    expect(await startCampaign('Saga')).toBe(false);
    expect(await read()).toHaveLength(3);
  });

  it('is only that of the same world and user', async () => {
    const others = [{ worldId: 'w', userId: 'other' }, { worldId: 'other', userId: 'u' }] as const;
    await startCampaign('Tale');
    await startCampaign('Saga', others[0]);
    expect(await read()).toHaveLength(3);
    expect(await read(others[0])).toEqual(['h3/1/Elsewhere']);
    expect(await read(others[1])).toEqual([]);
  });

  it('gives its maps to the game that runs it alone', async () => {
    const others = [{ worldId: 'w', userId: 'other' }, { worldId: 'other', userId: 'u' }] as const;
    const maps = async (of = OURS) => (await game(of).bookMaps()).map(({ hash }) => hash);
    const tale = (await store().find('Tale')) ?? 0;
    await store().saveMap(tale, map('m1', { shown: SHOWN, clean: true }));
    await store().saveMap(tale, map('m3', { shown: SHOWN, forPlayers: false, clean: true }));
    // None of these may be shown, whatever else is written down of them.
    await store().saveMap(tale, map('m4'));
    await store().saveMap(tale, map('m5', { shown: SHOWN, forPlayers: true }));
    await store().saveMap(tale, map('m6', { shown: SHOWN, clean: true, used: false }));
    await store().saveMap(tale, map('m7', { shown: SHOWN, clean: true, isMap: false }));
    await store().saveMap((await store().find('Saga')) ?? 0, map('m2', { shown: SHOWN, clean: true }));
    expect(await maps()).toEqual([]);
    await startCampaign('Tale');
    await startCampaign('Saga', others[0]);
    expect(await game().bookMaps()).toEqual(['m1', 'm3'].map((hash) => ({ hash, place: 'A mill', description: 'By a river', gridDrawn: true, shown: SHOWN })));
    expect(await maps(others[0])).toEqual(['m2']);
    expect(await maps(others[1])).toEqual([]);
  });

  it('tells what the DM may know of the scene of one of its maps, and only the game that made the scene and runs it', async () => {
    const other = { worldId: 'w', userId: 'other' } as const;
    const room = (label: string): KnownOfMap => ({ secretDoors: [], rooms: [{ label, middle: { col: 1, row: 1 } }] });
    const [known, more] = [room('1'), room('2')];
    await store().saveMap((await store().find('Tale')) ?? 0, map('m1', { shown: SHOWN, clean: true }));
    await startCampaign('Tale');
    await startCampaign('Tale', other);
    const file = await game().mapFile('scene', 'webp', { map: 'm1', known });
    expect(await game().mapKnown(file)).toEqual(known);
    expect(await game(other).mapKnown(file)).toBeUndefined();
    expect(await game().mapKnown('other.webp')).toBeUndefined();
    // The name stays, and what is known of it can have got better.
    expect(await game().mapFile('scene', 'webp', { map: 'm1', known: more })).toBe(file);
    expect(await game().mapFile('scene', 'webp')).toBe(file);
    expect(await game().mapKnown(file)).toEqual(more);
    // Not of a map of another adventure, nor of one that was not of a book.
    expect(await game().mapKnown(await game().mapFile('third', 'webp', { map: 'elsewhere', known }))).toBeUndefined();
    expect(await game().mapKnown(await game().mapFile('plain', 'webp'))).toBeUndefined();
  });

  it('keeps where the rooms and doors of a map are, without what Postgres refuses', async () => {
    const tale = (await store().find('Tale')) ?? 0;
    const floorPlan = { inside: true, rooms: [{ outline: [{ x: 1, y: 2.5 }], outdoors: false, label: '1\0', plan: 1 }, { outline: [], outdoors: true, label: null, plan: 2 }], doors: [] };
    await store().saveMap(tale, map('m1', { floorPlan }));
    expect(await store().maps(tale)).toMatchObject([{ floorPlan: { ...floorPlan, rooms: [{ label: '1' }, { label: null }] } }]);
  });

  it('stays when it is imported again', async () => {
    await startCampaign('Tale');
    await store().replace('tale', [file('book.pdf', 'h9', [section('Anew')], 'book')]);
    expect(await read()).toEqual(['h9/1/Anew']);
  });
});

it('imports a folder under its own name or the one given, and again in its place', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'dungeon-import-'));
  const printed: string[] = [];
  const run = (...argv: string[]) =>
    runImport({ argv, cwd: folder, env: { DATABASE_URL: loadTestDatabaseUrl(process.env) }, log: (line) => printed.push(line), fail: (line) => printed.push(line) });
  try {
    writeFileSync(join(folder, 'tale.pdf'), textPdf('Tale', 2));
    writeFileSync(join(folder, 'more.pdf'), textPdf('More', 1));
    expect(await run('.')).toBe(0);
    writeFileSync(join(folder, 'more.pdf'), textPdf('Else', 1));
    expect(await run('.')).toBe(0);
    expect(await run('.', 'Another Name')).toBe(0);
    expect(printed).toEqual([
      'Imported 2 of 2 PDF files (1 book, 1 other), 2 sections.',
      'Skipped: 0 without text, 0 that were there twice.',
      'Imported 2 of 2 PDF files (1 book, 1 other), 2 sections.',
      'Skipped: 0 without text, 0 that were there twice.',
      'This replaced the earlier import. Files that had not changed: 1.',
      'Imported 2 of 2 PDF files (1 book, 1 other), 2 sections.',
      'Skipped: 0 without text, 0 that were there twice.',
    ]);
    expect(await rows(sql`select name from adventures order by seq`)).toEqual([{ name: basename(folder) }, { name: 'Another Name' }]);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
