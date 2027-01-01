/**
 * The imported adventures. They belong to no game (see the schema), so every query here names its
 * adventure.
 */
import { and, asc, eq, inArray, notInArray, isNotNull, or, sql } from 'drizzle-orm';
import type { AdventureFile } from '../adventure/folder';
import type { MapRow, Shown, ShownWalls } from '../adventure/versions';
import { nameKey } from '../dm/plan';
import type { Prepared } from '../prepare/prepared';
import type { Database } from './client';
import { adventureFiles, adventureMaps, adventureSections, adventures, marksNow } from './schema';
import { storableJson } from './store';

export interface Saved {
  /** An adventure of this name was there before. */
  replaced: boolean;
  /** How many of the files have not changed since. */
  unchanged: number;
}

/** Sections a statement. Postgres takes 65,534 values at most. */
const AT_ONCE = 1_000;

/** Postgres refuses a NUL, and in `jsonb` half of a pair of surrogates. */
const storable = (text: string) => text.replaceAll('\u0000', '').toWellFormed();

const storableWalls = (walls: ShownWalls): ShownWalls => ('rooms' in walls ? { ...walls, rooms: walls.rooms.map((room) => ({ ...room, label: storable(room.label) })) } : walls);

/** What is there stays when a map is saved again. */
const KEPT = {
  floorPlan: sql`coalesce(excluded.floor_plan, ${adventureMaps.floorPlan})`,
  planOf: sql`coalesce(excluded.plan_of, ${adventureMaps.planOf})`,
  shown: sql`case
    when ${adventureMaps.shown} ? 'walls' and ${adventureMaps.shown}->'columns' = excluded.shown->'columns' and ${adventureMaps.shown}->'rows' = excluded.shown->'rows'
    then jsonb_set(excluded.shown, '{walls}', ${adventureMaps.shown}->'walls')
    else excluded.shown - 'walls' end`,
};

export function adventureStore(db: Database) {
  return {
    /** Of the book itself, from the folder that it was imported from. */
    async bookPath(adventure: number): Promise<string | undefined> {
      const [book] = await db.select({ path: adventureFiles.path }).from(adventureFiles).where(and(eq(adventureFiles.adventure, adventure), eq(adventureFiles.role, 'book')));
      return book?.path;
    },

    /** All or nothing: what fails leaves the earlier import as it was. */
    replace(name: string, files: AdventureFile[]): Promise<Saved> {
      const clean = storable(name);
      const key = nameKey(clean);
      return db.transaction(async (tx) => {
        const [earlier] = await tx.select({ seq: adventures.seq }).from(adventures).where(eq(adventures.key, key));
        // It also locks the row, so that two imports of one adventure follow each other.
        const [adventure] = await tx
          .insert(adventures)
          .values({ key, name: clean })
          .onConflictDoUpdate({ target: adventures.key, set: { name: clean, importedAt: new Date() } })
          .returning({ seq: adventures.seq });
        const ours = eq(adventureFiles.adventure, adventure!.seq);
        const hashes = files.map((file) => file.hash);
        await tx.delete(adventureFiles).where(and(ours, notInArray(adventureFiles.hash, hashes)));
        const kept = await tx.select({ seq: adventureFiles.seq }).from(adventureFiles).where(ours);
        // The text is read again even of an unchanged file: the reading may have got better.
        await tx.delete(adventureSections).where(inArray(adventureSections.file, kept.map((file) => file.seq)));

        for (const { hash, path, pages, role, sections } of files) {
          const [file] = await tx
            .insert(adventureFiles)
            .values({ adventure: adventure!.seq, hash, path: storable(path), pages, role })
            .onConflictDoUpdate({ target: [adventureFiles.adventure, adventureFiles.hash], set: { path: storable(path), pages, role } })
            .returning({ seq: adventureFiles.seq });
          const rows = sections.map((section, i) => ({
            file: file!.seq,
            number: i + 1,
            title: storable(section.title),
            above: section.above.map(storable),
            also: section.also.map(storable),
            page: section.page,
            lastPage: section.lastPage,
            text: storable(section.text),
          }));
          for (let at = 0; at < rows.length; at += AT_ONCE) await tx.insert(adventureSections).values(rows.slice(at, at + AT_ONCE));
        }
        return { replaced: earlier !== undefined, unchanged: kept.length };
      });
    },

    /** The adventure of that name, if one was imported. The other methods take what this gives. */
    async find(name: string): Promise<number | undefined> {
      const [found] = await db.select({ seq: adventures.seq }).from(adventures).where(eq(adventures.key, nameKey(storable(name))));
      return found?.seq;
    },

    /** Its pictures that a model has looked at. */
    async maps(adventure: number): Promise<MapRow[]> {
      const rows = await db.select().from(adventureMaps).where(eq(adventureMaps.adventure, adventure)).orderBy(asc(adventureMaps.seq));
      return rows.map(({ grid, gridX, gridY, ...rest }) => {
        const row: Omit<typeof rest, 'seq' | 'adventure' | 'prepared' | 'preparedMarks'> & { seq?: number; adventure?: number; prepared?: unknown; preparedMarks?: unknown } = rest;
        // It is not for `saveMap`, which could else put an earlier one back.
        delete row.prepared;
        delete row.preparedMarks;
        delete row.seq;
        delete row.adventure;
        return { ...row, grid: grid === null ? null : { size: grid, x: gridX ?? 0, y: gridY ?? 0 } };
      });
    },

    /** The number of each in the database, by its hash. It says nothing of what is on a map, so it can be shown to the user. */
    async numbers(adventure: number): Promise<Map<string, number>> {
      const rows = await db.select({ hash: adventureMaps.hash, seq: adventureMaps.seq }).from(adventureMaps).where(eq(adventureMaps.adventure, adventure));
      return new Map(rows.map(({ hash, seq }) => [hash, seq]));
    },

    /** The names of the copies for players that any adventure has, those that the user drew on among them. */
    async copies(): Promise<Set<string>> {
      const { shown, prepared } = adventureMaps;
      const rows = await db.select({ shown: sql<string | null>`${shown}->>'file'`, prepared: sql<string | null>`${prepared}->>'file'` }).from(adventureMaps).where(or(isNotNull(shown), isNotNull(prepared)));
      return new Set(rows.flatMap((row) => [row.shown, row.prepared]).filter((file) => file !== null));
    },

    /**
     * Keeps a map as the user prepared it, in place of what was kept of it before. Nothing else here changes it, but it is only offered while no other marks are known than now.
     * False, and nothing changes, if its copy for players is not that of `prepared` any more, or not clean: these marks may then not be painted over on it.
     */
    async savePrepared(adventure: number, hash: string, prepared: Prepared): Promise<boolean> {
      const it = and(eq(adventureMaps.adventure, adventure), eq(adventureMaps.hash, hash));
      const kept = await db
        .update(adventureMaps)
        .set({ prepared: storableJson(prepared) as Prepared, preparedMarks: marksNow })
        .where(and(it, eq(adventureMaps.clean, true), sql`${adventureMaps.shown}->>'file' = ${prepared.file}`))
        .returning({ seq: adventureMaps.seq });
      if (kept.length) return true;
      if (!(await db.select({ seq: adventureMaps.seq }).from(adventureMaps).where(it)).length) throw new Error('There is no such map in this adventure');
      return false;
    },

    /** The prepared maps of an adventure, by their hash, also those that have to be taken anew. */
    async prepared(adventure: number): Promise<Map<string, Prepared>> {
      const rows = await db.select({ hash: adventureMaps.hash, prepared: adventureMaps.prepared }).from(adventureMaps).where(and(eq(adventureMaps.adventure, adventure), isNotNull(adventureMaps.prepared))).orderBy(asc(adventureMaps.seq));
      return new Map(rows.flatMap(({ hash, prepared }) => (prepared ? [[hash, prepared] as const] : [])));
    },

    /**
     * In place of what was known of that picture. But an answer that was paid for, and which one serves it, are never
     * taken away. Nor are walls changed (`saveWalls` does), which only go with the squares that they are in.
     */
    async saveMap(adventure: number, { hash, grid, ...map }: MapRow): Promise<void> {
      const floorPlan = map.floorPlan && { ...map.floorPlan, rooms: map.floorPlan.rooms.map((room) => ({ ...room, label: room.label === null ? null : storable(room.label) })) };
      const about = { ...map, floorPlan, place: storable(map.place), description: storable(map.description), grid: grid?.size ?? null, gridX: grid?.x ?? null, gridY: grid?.y ?? null };
      await db.insert(adventureMaps).values({ adventure, hash, ...about }).onConflictDoUpdate({ target: [adventureMaps.adventure, adventureMaps.hash], set: { ...about, ...KEPT } });
    },

    /** Shows a map as it is given, with its squares and its walls at once, so that nobody ever gets the one without the other. */
    async saveShown(adventure: number, hash: string, shown: Shown | null): Promise<void> {
      await db.update(adventureMaps).set({ shown: shown && { ...shown, ...(shown.walls && { walls: storableWalls(shown.walls) }) } }).where(and(eq(adventureMaps.adventure, adventure), eq(adventureMaps.hash, hash)));
    },

    /** Gives a map walls, or takes them away, if it is still shown in those squares. */
    async saveWalls(adventure: number, hash: string, walls: ShownWalls | null, { columns, rows }: Pick<Shown, 'columns' | 'rows'>): Promise<void> {
      const clean = walls && storableWalls(walls);
      const { shown } = adventureMaps;
      await db
        .update(adventureMaps)
        .set({ shown: clean ? sql`jsonb_set(${shown}, '{walls}', ${JSON.stringify(clean)}::jsonb)` : sql`${shown} - 'walls'` })
        .where(and(eq(adventureMaps.adventure, adventure), eq(adventureMaps.hash, hash), sql`${shown} @> ${JSON.stringify({ columns, rows })}::jsonb`));
    },
  };
}
