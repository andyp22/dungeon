/**
 * The pictures of an adventure as they came, with the marks for the DM on them: to lay them over the copies for players
 * that the user draws on, and to tell which are surely the same map. Nothing here is printed or leaves this PC.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Canvas } from '@napi-rs/canvas';
import { z } from 'zod';
import { whiten } from '../adventure/black';
import { pixelHash } from '../adventure/pdf-pictures';
import { type Look, alike, lookOf, mapIn, resized, withoutEdge } from '../adventure/picture';
import { sameMap } from '../adventure/same';
import { type Found, hashOf, openFolder } from '../adventure/scan';
import { type MapRow, isMarked } from '../adventure/versions';
import { readKept, writeWhole } from './kept';

/** To be raised when pictures are compared in another way. */
const COMPARING = 1;
/** How far the shape of a picture may be from that of its map. */
const SAME_SHAPE = 0.01;

const placesSchema = z.record(z.string(), z.object({ path: z.string(), page: z.int(), index: z.int(), stamp: z.string() }));
/** Those that are in none of the PDF files, by what these files were then. */
const missingSchema = z.record(z.string(), z.string());
const comparedSchema = z.record(z.string(), z.boolean());

/** What was found out before, or nothing: it is only there to be quicker. */
async function known<Kept>(path: string, schema: z.ZodType<Kept>, none: Kept): Promise<Kept> {
  return schema.safeParse(await readKept(path).catch(() => undefined)).data ?? none;
}

export interface Layer {
  canvas: Canvas;
  /** The hash of the picture that it is. */
  of: string;
  /** False if that only looks like the same map. */
  isSure: boolean;
}

const isLike = (a: Pick<Look, 'width' | 'height'>, b: Pick<Look, 'width' | 'height'>) => Math.abs((a.width * b.height) / (a.height * b.width) - 1) <= SAME_SHAPE;

/** `cache` is the folder in which it is kept where pictures are and which are the same. */
export function openOriginals({ folder, cache, failed }: { folder: string; cache: string; failed: (what: string, error: unknown) => void }) {
  const source = openFolder(folder);
  const [placesFile, missingFile, comparedFile] = [join(cache, 'places.json'), join(cache, 'missing.json'), join(cache, 'compared.json')];
  const found = new Map<string, Found>();
  /** How those from files look when they are made like those from PDFs. */
  const looks = new Map<string, Look | undefined>();
  let compared: Record<string, boolean> | undefined;
  let isNew = false;
  const keep = async () => {
    if (compared && isNew) await writeWhole(comparedFile, JSON.stringify(compared));
    isNew = false;
  };

  const stampOf = async (path: string) => {
    const at = await stat(join(folder, path)).catch(() => null);
    return at?.isFile() ? `${at.size}:${at.mtimeMs}` : undefined;
  };

  async function pdfsNow(): Promise<string> {
    const paths = (await readdir(folder, { recursive: true })).filter((path) => /\.pdf$/i.test(path)).sort();
    return hashOf(Buffer.from(JSON.stringify(await Promise.all(paths.map(async (path) => [path, await stampOf(path)])))));
  }

  /** The part of a picture that is its map. One from a file is made like those from PDFs if it is compared with one. */
  async function mapOf({ hash, inPdf, area }: Pick<MapRow, 'hash' | 'inPdf' | 'area'>, asInPdf = inPdf): Promise<Canvas | undefined> {
    const at = found.get(hash);
    if (!at) return undefined;
    const canvas = await source.canvas(at, true);
    if (at.at && pixelHash(canvas) !== hash) throw new Error('the picture changed');
    return mapIn(asInPdf ? whiten(canvas) : canvas, area);
  }

  async function lookLikePdf(row: MapRow): Promise<Look | undefined> {
    if (row.inPdf) return row;
    if (!looks.has(row.hash)) {
      const canvas = await mapOf(row, true);
      looks.set(row.hash, canvas && lookOf(canvas));
    }
    return looks.get(row.hash);
  }

  /** Whether they look the same in small. */
  async function looksSame(one: MapRow, other: MapRow): Promise<boolean> {
    if (!isLike(one, other)) return false;
    const isMixed = one.inPdf !== other.inPdf;
    const [small, another] = isMixed ? [await lookLikePdf(one), await lookLikePdf(other)] : [one, other];
    return small !== undefined && another !== undefined && alike(small, another);
  }

  async function compare(one: MapRow, other: MapRow): Promise<boolean> {
    // What does not even look alike in small need not be read.
    if (!(await looksSame(one, other))) return false;
    const [a, b] = [await mapOf(one, one.inPdf || other.inPdf), await mapOf(other, one.inPdf || other.inPdf)];
    if (!a || !b) return false;
    const grids = [one, other].flatMap(({ grid, width }) => (grid ? [{ grid, width }] : []));
    return sameMap(a, b) || (grids.length > 0 && sameMap(a, b, grids));
  }

  /** Whether both are surely the same map. If one is not there it counts what was found when it was. */
  async function isSame(one: MapRow, other: MapRow): Promise<boolean> {
    compared ??= await known(comparedFile, comparedSchema, {});
    const about = [one, other].map(({ hash, area, width, grid }) => JSON.stringify([hash, area && [area.x, area.y, area.width, area.height], width, grid && [grid.size, grid.x, grid.y]])).sort();
    const pair = hashOf(Buffer.from(JSON.stringify([COMPARING, about])));
    const before = compared[pair];
    if (before !== undefined) return before;
    if (!found.has(one.hash) || !found.has(other.hash)) return false;
    try {
      isNew = true;
      return (compared[pair] = await compare(one, other));
    } catch (error) {
      failed('Two pictures could not be compared', error);
      return false;
    }
  }

  return {
    /** Finds where these are. A PDF is only gone through if one of them has to be in one and it is not known where, as that takes minutes for a book. */
    async locate(rows: readonly MapRow[], beforeReading: () => void = () => {}): Promise<{ missing: string[]; read: boolean }> {
      const wanted = new Set(rows.map(({ hash }) => hash));
      const scan = async (pdfs: boolean) => {
        const { pictures, pdfsRead } = await source.scan({ pdfs, isKnown: () => false, known: () => {}, failed: (what, error) => failed(`${what} could not be read`, error) });
        for (const picture of pictures) if (wanted.has(picture.hash) && !found.has(picture.hash)) found.set(picture.hash, picture);
        return pdfsRead;
      };
      if (rows.some(({ inPdf }) => !inPdf)) await scan(false);
      const places = await known(placesFile, placesSchema, {});
      for (const { hash } of rows.filter(({ inPdf }) => inPdf)) {
        const at = places[hash];
        if (at && (await stampOf(at.path)) === at.stamp) found.set(hash, { hash, number: 0, path: at.path, at: { page: at.page, index: at.index } });
      }
      const inNone = await known(missingFile, missingSchema, {});
      const pdfs = await pdfsNow();
      const read = rows.some(({ hash, inPdf }) => inPdf && !found.has(hash) && inNone[hash] !== pdfs);
      if (read) {
        beforeReading();
        const isAllRead = await scan(true);
        for (const { hash, path, at } of found.values()) {
          const stamp = at && (await stampOf(path));
          if (at && stamp) places[hash] = { path, page: at.page, index: at.index, stamp };
        }
        await writeWhole(placesFile, JSON.stringify(places));
        // On a page that could not be read it may still be.
        if (isAllRead) for (const { hash, inPdf } of rows) if (inPdf && !found.has(hash)) inNone[hash] = pdfs;
        await writeWhole(missingFile, JSON.stringify(inNone));
      }
      return { missing: [...wanted].filter((hash) => !found.has(hash)), read };
    },

    isSame,

    /** The original of a map with the marks on it, exactly as large as its copy and cut like it: its own, or that of a marked version of `others`, one that is surely the same before one that only looks so. `missing` if there is one that could not be read. */
    async layerFor(row: MapRow, others: readonly MapRow[]): Promise<Layer | 'missing' | undefined> {
      const { shown, width, height } = row;
      if (!shown) return undefined;
      const marked = others.filter((other) => other.hash !== row.hash && other.isMap && isMarked(other));
      let isMissing = false;
      const layerOf = async (other: MapRow, isSure: boolean): Promise<Layer | undefined> => {
        try {
          const whole = await mapOf(other);
          if (whole && !isLike(whole, row)) return undefined;
          isMissing ||= !whole;
          if (!whole) return undefined;
          const placed = whole.width === width && whole.height === height ? whole : resized(whole, width, height);
          return { canvas: withoutEdge(placed, shown.crop), of: other.hash, isSure };
        } catch (error) {
          failed('An original could not be read', error);
          isMissing = true;
          return undefined;
        }
      };
      const own = isMarked(row) ? await layerOf(row, true) : undefined;
      if (own) return own;
      for (const other of marked) {
        const layer = (await isSame(row, other)) ? await layerOf(other, true) : undefined;
        if (layer) return layer;
      }
      for (const other of marked) {
        const layer = (await looksSame(row, other).catch(() => false)) ? await layerOf(other, false) : undefined;
        if (layer) return layer;
      }
      return isMissing ? 'missing' : undefined;
    },

    /** What was found out is kept for the next run. */
    async close() {
      await source.close();
      await keep();
    },
  };
}

export type Originals = ReturnType<typeof openOriginals>;

/** How deep under the folder it is looked. */
const DEPTH = 4;

/** The folder that an adventure was imported from, by the files that were read in it. Nothing if none under this one has them all. */
export async function findFolder(under: string, files: readonly { path: string; hash: string }[], depth = 0): Promise<string | undefined> {
  if (!files.length) return undefined;
  const isIt = async () => {
    for (const { path } of files) if (!(await stat(join(under, path)).catch(() => null))?.isFile()) return false;
    for (const { path, hash } of files) if (hashOf(await readFile(join(under, path))) !== hash) return false;
    return true;
  };
  if (await isIt()) return under;
  if (depth === DEPTH) return undefined;
  const inside = await readdir(under, { withFileTypes: true }).catch(() => []);
  for (const entry of inside.filter((each) => each.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const found = await findFolder(join(under, entry.name), files, depth + 1);
    if (found) return found;
  }
  return undefined;
}
