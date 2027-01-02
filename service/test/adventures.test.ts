import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AdventureFile } from '../src/adventure/folder';
import { runImport } from '../src/adventure/run';
import type { Section } from '../src/adventure/sections';
import { testRow as map } from '../src/adventure/test-map';
import { textPdf } from '../src/adventure/test-pdf';
import type { Shown } from '../src/adventure/versions';
import { loadTestDatabaseUrl } from '../src/config';
import { adventureStore } from '../src/db/adventures';
import { migrateDatabase } from '../src/db/migrate';
import { adventureMaps } from '../src/db/schema';
import { gameStore } from '../src/db/store';
import type { KnownOfMap } from '../src/maps/known';
import { type Prepared, knownOf } from '../src/prepare/prepared';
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
const PREPARED: Prepared = {
  file: `${'e'.repeat(64)}.webp`, also: ['m9'],
  scene: { width: 500, height: 400, gridSize: 50, feet: 5, walls: [{ c: [0, 50, 100, 50], move: 20, sight: 20, light: 20, sound: 20 }], lights: [], lit: true },
  known: {
    secretDoors: [{ open: [[50, 50, 100, 50]], add: [], door: [50, 50, 100, 50], at: { col: 1, row: 1 }, locked: true }],
    map: { columns: 10, rows: 8, rooms: [{ label: '1', middle: { col: 1, row: 0 }, squares: [0, 10] }], ways: [], start: { col: 2, row: 2 } },
    book: { file: 'h1', from: 3, to: 4 },
  },
};
const SHOWN = { file: `${'f'.repeat(64)}.webp`, columns: 12.5, rows: 10, feet: 10, crop: [3, 0] as [number, number] };
/** The picture that was drawn on. */
const DRAWN_ON = { ...SHOWN, file: PREPARED.file };
const store = () => adventureStore(connection.db);
const showInstead = (adventure: number, hash: string, shown: Shown | null) => connection.db.update(adventureMaps).set({ shown }).where(and(eq(adventureMaps.adventure, adventure), eq(adventureMaps.hash, hash)));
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
    expect(await game().bookMaps()).toEqual(['m1', 'm3'].map((hash) => ({ hash, place: 'A mill', description: 'By a river', gridDrawn: true, shown: SHOWN, prepared: null })));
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

  it('keeps what was once paid for and is no longer read, whatever is saved of the picture, and gives no walls that it was shown with', async () => {
    const tale = (await store().find('Tale'))!;
    await store().saveMap(tale, map('m1', { shown: SHOWN, clean: true }));
    await connection.db.execute(sql`update adventure_maps set floor_plan = '{"inside": true}', plan_of = 'm2', shown = shown || '{"walls": {"of": "m2"}}'`);
    expect(JSON.stringify(await store().maps(tale))).not.toMatch(/floorPlan|inside/);
    for (const planOf of [null, 'm3']) await store().saveMap(tale, map('m1', { shown: SHOWN, clean: true, place: 'Other', planOf }));
    expect(await rows(sql`select place, floor_plan, plan_of, shown from adventure_maps`)).toEqual([{ place: 'Other', floor_plan: { inside: true }, plan_of: 'm2', shown: SHOWN }]);
  });

  describe('with a map that the user prepared', () => {
    const tale = async () => (await store().find('Tale'))!;
    const kept = async () => (await store().prepared(await tale())).get('m1');
    beforeEach(async () => {
      await store().saveMap(await tale(), map('m1', { shown: DRAWN_ON, clean: true }));
      expect(await store().savePrepared(await tale(), 'm1', PREPARED)).toBe(true);
    });

    it('is not taken when its picture is another now, or has not passed its check, and what was kept stays', async () => {
      const other = { ...PREPARED, also: [] };
      await showInstead(await tale(), 'm1', SHOWN);
      expect(await store().savePrepared(await tale(), 'm1', other)).toBe(false);
      await showInstead(await tale(), 'm1', null);
      expect(await store().savePrepared(await tale(), 'm1', other)).toBe(false);
      await store().saveMap(await tale(), map('m1', { shown: DRAWN_ON, clean: false }));
      expect(await store().savePrepared(await tale(), 'm1', other)).toBe(false);
      expect(await kept()).toEqual(PREPARED);
      await store().saveMap(await tale(), map('m1', { shown: DRAWN_ON, clean: true }));
      expect(await store().savePrepared(await tale(), 'm1', other)).toBe(true);
    });

    it('gives it as it was kept, and it is no longer there once another takes its place', async () => {
      expect([...(await store().prepared(await tale()))]).toEqual([['m1', PREPARED]]);
      expect((await store().prepared((await store().find('Saga'))!)).size).toBe(0);
      await store().savePrepared(await tale(), 'm1', { ...PREPARED, also: [], known: { ...PREPARED.known, map: { ...PREPARED.known.map, rooms: [{ ...PREPARED.known.map.rooms[0]!, label: '2\0' }] } } });
      expect(await kept()).toMatchObject({ also: [], known: { map: { rooms: [{ label: '2' }] } } });
    });

    it('is not kept for a picture that is not there, or work would be lost unsaid', async () => {
      await expect(store().savePrepared(await tale(), 'none', PREPARED)).rejects.toThrow(/no such map/);
    });

    it('keeps it whatever else is saved of the picture, and when the book is imported again', async () => {
      const [before] = await store().maps(await tale());
      expect(before).not.toHaveProperty('prepared');
      const better = { ...PREPARED, also: [] };
      await store().savePrepared(await tale(), 'm1', better);
      await store().saveMap(await tale(), before!);
      await showInstead(await tale(), 'm1', { ...SHOWN, file: `${'d'.repeat(64)}.webp` });
      await showInstead(await tale(), 'm1', null);
      await store().replace('Tale', [file('book.pdf', 'h9', [section('Anew')], 'book')]);
      expect(await kept()).toEqual(better);
    });

    it('keeps its picture, though another is shown now', async () => {
      await showInstead(await tale(), 'm1', SHOWN);
      expect(await store().copies()).toEqual(new Set([SHOWN.file, PREPARED.file]));
      await showInstead(await tale(), 'm1', null);
      expect(await store().copies()).toEqual(new Set([PREPARED.file]));
    });

    it('offers it though its picture is not shown any more, as long as players may see it', async () => {
      await startCampaign('Tale');
      const offered = async () => (await game().bookMaps()).map(({ hash, shown, prepared }) => ({ hash, shown, prepared }));
      expect(await offered()).toEqual([{ hash: 'm1', shown: DRAWN_ON, prepared: PREPARED }]);
      await showInstead(await tale(), 'm1', null);
      expect(await offered()).toEqual([{ hash: 'm1', shown: null, prepared: PREPARED }]);
      for (const not of [{ clean: false }, { used: false }, { isMap: false }]) {
        await store().saveMap(await tale(), map('m1', { clean: true, ...not }));
        expect(await offered()).toEqual([]);
      }
    });

    it.each([
      ['by a look', { marks: [{ circles: [], rects: [{ x: 1, y: 2, width: 3, height: 4 }], lines: [] }, { circles: [], rects: [], lines: [] }] }],
      ['by hand', { byHand: { circles: [], rects: [{ x: 1, y: 2, width: 3, height: 4 }], lines: [] } }],
    ] as unknown as [string, Partial<Parameters<typeof map>[1]>][])('never offers the picture that was drawn on once a mark was found on it %s, until it is prepared on the new one', async (_how, found) => {
      await startCampaign('Tale');
      const files = async () => (await game().bookMaps()).map(({ shown, prepared }) => [shown?.file, prepared?.file]);
      const painted = { ...SHOWN, file: `${'d'.repeat(64)}.webp` };
      expect(await files()).toEqual([[PREPARED.file, PREPARED.file]]);
      await store().saveMap(await tale(), map('m1', { ...found, shown: DRAWN_ON, clean: false }));
      expect(await files()).toEqual([]);
      await store().saveMap(await tale(), map('m1', { ...found, shown: painted, clean: true }));
      expect(await files()).toEqual([[painted.file, undefined]]);
      await showInstead(await tale(), 'm1', null);
      expect(await files()).toEqual([]);
      // What was drawn is still there to be taken anew.
      expect(await kept()).toEqual(PREPARED);
      await showInstead(await tale(), 'm1', painted);
      await store().savePrepared(await tale(), 'm1', { ...PREPARED, file: painted.file });
      expect(await files()).toEqual([[painted.file, painted.file]]);
    });

    it('gives what the DM may know of each prepared map of the book that is offered, to the game that runs it alone', async () => {
      const other = { worldId: 'w', userId: 'other' } as const;
      const places = [{ name: '1 Stairs to 2', squares: [3, 1], text: 'Steep.' }];
      const marked: Prepared = { ...PREPARED, known: { ...PREPARED.known, places } };
      const before = knownOf((await kept())!);
      await store().savePrepared(await tale(), 'm1', marked);
      await store().saveMap(await tale(), map('m2', { shown: SHOWN, clean: true }));
      const saga = (await store().find('Saga'))!;
      await store().saveMap(saga, map('m3', { shown: DRAWN_ON, clean: true }));
      await store().savePrepared(saga, 'm3', PREPARED);
      expect(await game().preparedMaps()).toEqual([]);
      await startCampaign('Tale');
      await startCampaign('Saga', other);
      expect(await game().preparedMaps()).toEqual([{ hash: 'm1', also: ['m9'], known: marked.known }]);
      expect((await game(other).preparedMaps()).map(({ hash }) => hash)).toEqual(['m3']);
      expect(await game({ worldId: 'other', userId: 'u' }).preparedMaps()).toEqual([]);
      // Of the scene it is told which of them it is, and the places come with it.
      const scene = await game().mapFile('scene', 'webp', { map: 'm1', known: knownOf(marked) });
      expect(await game().mapKnown(scene)).toMatchObject({ prepared: { hash: 'm1', places } });
      // One that was taken before there were places gets them once it is taken again.
      const old = await game().mapFile('old', 'webp', { map: 'm1', known: before });
      expect(await game().mapKnown(old)).toMatchObject({ prepared: { places } });
      // As with the maps that are offered: not while it may show a mark.
      await store().saveMap(await tale(), map('m1', { shown: DRAWN_ON, clean: false }));
      expect(await game().preparedMaps()).toEqual([]);
    });

    it('tells the DM at once of rooms, pages and secret doors that were put right, but only on the scene that they are of', async () => {
      const labelled = (label: string, more: object = {}): Prepared => ({ ...PREPARED, known: { ...PREPARED.known, map: { ...PREPARED.known.map, rooms: [{ ...PREPARED.known.map.rooms[0]!, label }] }, book: { file: 'h1', from: 5, to: 6 } }, ...more });
      await startCampaign('Tale');
      const stored = async () => knownOf((await kept())!);
      const scene = await game().mapFile('scene', 'webp', { map: 'm1', known: await stored() });
      expect(await game().mapKnown(scene)).toMatchObject({ secretDoors: [{ locked: true }], rooms: [{ label: '1', middle: { col: 1, row: 0 } }], prepared: { gridSize: 50, map: PREPARED.known.map, book: { from: 3 } } });
      await store().savePrepared(await tale(), 'm1', labelled('2'));
      expect(await game().mapKnown(scene)).toMatchObject({ rooms: [{ label: '2' }], prepared: { book: { from: 5 } } });
      expect(await game({ worldId: 'w', userId: 'other' }).mapKnown(scene)).toBeUndefined();
      // Other walls are another scene, and the one on the table stays as it was.
      await store().savePrepared(await tale(), 'm1', labelled('3', { scene: { ...PREPARED.scene, walls: [] } }));
      expect(await game().mapKnown(scene)).toMatchObject({ rooms: [{ label: '1' }] });
      const next = await game().mapFile('scene of the other walls', 'webp', { map: 'm1', known: await stored() });
      expect(await game().mapKnown(next)).toMatchObject({ rooms: [{ label: '3' }] });
    });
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
