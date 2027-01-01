/**
 * The command that makes maps of the pictures of an imported adventure, as `maps-cli.ts` runs it. Like the
 * import it prints counts and kinds of failure only: never a file name, or anything that the model said.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { Canvas } from '@napi-rs/canvas';
import { loadLookConfig } from '../config';
import { adventureStore } from '../db/adventures';
import type { Database } from '../db/client';
import { holdAlone } from '../db/lock';
import { openDatabase } from '../db/open';
import { createProvider } from '../dm/providers';
import type { DmProvider, TokenCounts } from '../dm/providers/types';
import { FILE_LIMITS } from '../maps/files';
import { pictureOf, withoutMetadata } from '../maps/picture';
import { readCorrections } from './corrections';
import { Refused, Stopped, Unsaved, kindOf, nothing } from './failure';
import { type Asking, QUARTERS, lookAgain, lookFirst } from './look';
import { type HandMarks, type Marks, type Part, copyParts, isEmpty, joined, paintOut } from './paint-out';
import { whiten } from './black';
import { pixelHash } from './pdf-pictures';
import { type Grid, type Look, alike, forModel, lookOf, mapIn, resized, withoutEdge, working } from './picture';
import { sameMap, sameSquares } from './same';
import { type Found, hashOf, openFolder } from './scan';
import { createWalls, numbered, whyNotFrom } from './walls-run';
import { CHECKS, type HeldBack, type MapRow, type Shown, type Told, USUAL_SQUARE, drawnOn, isMarked, isOpen, isSized, signs, squaresOf, versionsOf } from './versions';

const USAGE = 'Usage: npm run adventure:maps -- <folder> [name] [--count] [--images-only] [--at-most=<n>] [--page=<n>] [--walls]';
const AT_MOST = /^--at-most=([1-9]\d*)$/;
const PAGE = /^--page=([1-9]\d*)$/;
/** One look takes a model well under a minute, and one for the walls some two. */
const PATIENCE_MS = 5 * 60_000;
const WALLS_PATIENCE_MS = 10 * 60_000;
/** How often an answer that was paid for is tried to be stored, and how long to wait in between. */
const SAVES = 4;
const SAVE_WAIT_MS = 1_000;

export interface MapsRun {
  argv: string[];
  env: Record<string, string | undefined>;
  cwd: string;
  /** Where the copies for players are kept. */
  pictures: string;
  /** The file with what a person put right of the maps. It need not be there. */
  corrections: string;
  open?: (url: string) => Promise<{ db: Database; close: () => Promise<void> }>;
  /** Asked in place of the one that GM_PROVIDER names. */
  provider?: DmProvider | undefined;
  /** Stops it between two pictures, or while the model looks at one. */
  signal?: AbortSignal | undefined;
  saveWaitMs?: number;
  log: (line: string) => void;
  fail: (line: string) => void;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const pick = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

/** What was used, as each response says it. */
function tally() {
  const total = { asked: 0, in: 0, out: 0, read: 0, written: 0 };
  return {
    add: (usage: TokenCounts) => {
      total.asked++;
      total.in += usage.inputTokens;
      total.out += usage.outputTokens;
      total.read += usage.cacheReadTokens;
      total.written += usage.cacheWriteTokens;
    },
    said: () => (total.asked ? [`Tokens used: ${total.in} in, ${total.out} out, ${total.read} read from the cache, ${total.written} written to it.`] : []),
  };
}

/** Writes a copy for players under a name that is made of what is in it. */
async function keep(into: string, bytes: Buffer, kind: string): Promise<string> {
  const file = `${hashOf(bytes)}.${kind}`;
  await mkdir(into, { recursive: true });
  const partial = join(into, `${randomUUID()}.tmp`);
  try {
    await writeFile(partial, bytes);
    await rename(partial, join(into, file));
  } catch (error) {
    await rm(partial, { force: true }).catch(() => {});
    throw error;
  }
  return file;
}

/** To be raised when maps are painted or saved in another way, so that every copy is made again. */
const MAKING = 2;
/** To be raised when pictures are compared in another way for their squares. */
const COMPARING = 2;
const COPY = /^[a-f0-9]{64}\.(png|jpg|webp)$/;

/** The same for the same values: the database gives the keys of an object in another order. */
const settled = (value: unknown) => JSON.stringify(value, (_key, one: unknown) => (one && typeof one === 'object' && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort(([a], [b]) => (a < b ? -1 : 1))) : one));

const NOTHING: Marks = { circles: [], rects: [], lines: [] };

/** The part to cut a picture to, if it is worth it. A model does not hit the edge exactly. */
function areaOf(area: Part | null): Part | null {
  if (!area) return null;
  const { x, y } = area;
  const [width, height] = [Math.min(area.width, 1_000 - x), Math.min(area.height, 1_000 - y)];
  return width < 1 || height < 1 || (width >= 980 && height >= 980) ? null : { x, y, width, height };
}

/** Gives the exit code. */
export async function runMaps({ argv, env, cwd, pictures, corrections: file, open = openDatabase, provider: given, signal = new AbortController().signal, saveWaitMs = SAVE_WAIT_MS, log, fail }: MapsRun): Promise<number> {
  let connection;
  let letGo: Awaited<ReturnType<typeof holdAlone>>;
  let folder: ReturnType<typeof openFolder> | undefined;
  const tokens = tally();
  try {
    const flags = argv.filter((one) => one.startsWith('--'));
    const [where, named, ...rest] = argv.filter((one) => !one.startsWith('--'));
    if (!where || rest.length > 0 || flags.some((flag) => !['--count', '--images-only', '--walls'].includes(flag) && !AT_MOST.test(flag) && !PAGE.test(flag))) throw new Refused(USAGE);
    const limits = flags.flatMap((flag) => AT_MOST.exec(flag)?.[1] ?? []);
    const ofPages = flags.flatMap((flag) => PAGE.exec(flag)?.[1] ?? []);
    if (limits.length > 1 || ofPages.length > 1) throw new Refused(USAGE);
    /** The one page of the book whose pictures may be sent, if not all may. */
    const page = ofPages[0] === undefined ? undefined : Number(ofPages[0]);
    /** How many pictures may be sent for a first look, or maps for their walls. */
    const atMost = Number(limits[0] ?? Infinity);
    const [onlyCount, imagesOnly, onlyWalls] = [flags.includes('--count'), flags.includes('--images-only'), flags.includes('--walls')];
    if (page !== undefined && (imagesOnly || onlyWalls)) throw new Refused(USAGE);
    // npm runs scripts from the repository; INIT_CWD is where it was called.
    const root = resolve(env.INIT_CWD ?? cwd, where);
    const name = named?.trim() || basename(root);
    if (!name) throw new Refused(`Give the name of the adventure. ${USAGE}`);
    const { databaseUrl, gm } = loadLookConfig(env);
    const provider = given ?? createProvider(gm);
    const corrections = await readCorrections(file);
    connection = await open(databaseUrl);
    if (!onlyCount && !(letGo = await holdAlone(databaseUrl))) throw nothing('Another npm run adventure:maps, or maps:prepare or maps:collect, is running. Wait until it has ended: two at a time could pay twice for the same, or take a picture that is being changed.');
    const store = adventureStore(connection.db);
    const adventure = await store.find(name);
    if (adventure === undefined) throw nothing('There is no adventure of that name. Import it first with npm run adventure:import, or give the name it was imported under.');

    let failures = 0;
    const failed = (what: string, error: unknown) => {
      failures++;
      fail(`${what} could not be read (${kindOf(error)}).`);
    };
    const rows = new Map((await store.maps(adventure)).map((row) => [row.hash, row]));
    /**
     * What is stored of those that are to be shown in other squares than before, or again, while the walls for these are
     * still to be made. It stays until both can be stored at once, whatever ends the run before that.
     */
    const postponed = new Map<string, MapRow['shown']>();
    const asStored = (row: MapRow): MapRow => (postponed.has(row.hash) ? { ...row, shown: postponed.get(row.hash)! } : row);
    /** By which the user finds a map that needs to be looked at. */
    let numbers = await store.numbers(adventure);
    /** The picture whose answer a person wants the walls of a map made of. */
    const givenBy = (hash: string) => {
      const { walls: wanted } = corrections.get(hash) ?? {};
      return typeof wanted === 'object' ? wanted.from : undefined;
    };
    for (const row of rows.values()) {
      const by = givenBy(row.hash);
      const why = by === undefined ? undefined : whyNotFrom(row, rows.get(by));
      if (why) throw nothing(`The file with corrections gives number ${numbers.get(row.hash) ?? '?'} the walls of another picture, but ${why}.`);
    }
    /** The copies that this adventure had or got. */
    const copies = new Set([...rows.values()].flatMap(({ shown }) => shown?.file ?? []));
    /** Those that are clean, but on which something could not be painted over. No look would find it after this. */
    const unpainted = new Set<string>();
    /** The pixels of each picture that is there, as it is worked on. */
    const works = new Map<string, string>();
    /** `working`, with the grid that was put right by hand, if one was. */
    const workOf = (hash: string, canvas: Canvas, area: Part | null) => working(canvas, area, corrections.get(hash)?.grid);
    /** How large the squares are that were measured on each, also where a person gave others. */
    const lines = new Map<string, number | undefined>();
    /** How large a square is taken to be on each to look at it when none is known, as it was made smaller with the picture. */
    const usual = new Map<string, number>();
    /** What painting follows: the squares that are drawn. What only code found may be a floor of tiles. One that a person gave does not change how it is painted. */
    const squareOf = ({ hash, gridDrawn }: MapRow) => (gridDrawn ? lines.get(hash) : undefined);
    /** The marks that a person gives now. If the file says nothing of them, those from before: a check may have passed only thanks to them. */
    const byHandOf = (hash: string, before: HandMarks | null): HandMarks | null => {
      const { marks = before } = corrections.get(hash) ?? {};
      return marks && (!isEmpty(marks) || marks.copies) ? marks : null;
    };
    const measured = (hash: string, canvas: Canvas, area: Part | null) => {
      const work = workOf(hash, canvas, area);
      works.set(hash, pixelHash(work.canvas));
      lines.set(hash, work.lines);
      usual.set(hash, USUAL_SQUARE * work.scale);
      return work.measured;
    };
    folder = openFolder(root);
    const source = folder;
    const scan = await source.scan({
      pdfs: !imagesOnly,
      isKnown: (hash) => (!onlyCount || onlyWalls) && rows.has(hash),
      // Measured again, as the measuring may have got better. It costs nothing.
      known: (hash, canvas) => {
        const row = rows.get(hash)!;
        rows.set(hash, { ...row, ...measured(hash, canvas, row.area) });
      },
      failed,
    }).catch((error: unknown) => {
      throw nothing(`The folder could not be read (${kindOf(error)}).`);
    });
    const total = scan.files + scan.inPdfs;
    if (!total && !failures) throw nothing(`No pictures (PNG, JPEG or WebP${imagesOnly ? '' : ', or in PDF files'}) in that folder.`);
    const found = new Map(scan.pictures.map((picture) => [picture.hash, picture]));
    const book = page === undefined ? undefined : await store.bookPath(adventure);
    const isAsked = ({ path, at }: Found) => page === undefined || (path === book && at?.page === page);
    if (page !== undefined && !scan.pictures.some(isAsked)) throw nothing(`There is no picture that can be a map on page ${page} of the book, as the PDF viewer counts.`);
    const unseen = scan.pictures.filter(({ hash }) => !rows.has(hash));
    const fresh = unseen.filter(isAsked);
    const before = found.size - unseen.length;
    const left = onlyWalls
      ? `${pick(fresh.length, 'was', 'were')} not and ${fresh.length === 1 ? 'is' : 'are'} left out of this run`
      : `${fresh.length} to be looked at${fresh.length > atMost ? `, at most ${atMost} of them in this run,` : ''}${fresh.length ? ` by ${gm.model}, each once and sent as 1 image` : ''}`;
    log(`${count(total, 'picture')} found, ${scan.files} in files and ${imagesOnly ? 'PDF files left out' : `${scan.inPdfs} in PDF files`}: ${pick(scan.twice, 'is', 'are')} there twice, ${pick(before, 'was', 'were')} looked at before, ${left}.`);
    for (const was of rows.values()) {
      const byHand = byHandOf(was.hash, was.byHand);
      // The copy may show what a person has found on it since, so it is no longer offered, whatever comes of this run.
      const row = settled(byHand) === settled(was.byHand) ? was : { ...was, byHand, shown: null, ...(byHand?.instead && { marks: [NOTHING], clean: false }) };
      rows.set(row.hash, row);
      // What could not be read, or was left out, may well be there.
      const isSure = row.inPdf ? scan.pdfsRead : scan.filesRead;
      if (found.has(row.hash) || isSure) rows.set(row.hash, { ...row, used: found.has(row.hash) });
    }
    const waits = [...rows.values()].filter((row) => isOpen(row) && found.has(row.hash));
    const waiting = waits.filter(({ hash }) => isAsked(found.get(hash)!)).length;
    if (page !== undefined) log(`Left out, as they are not on page ${page} of the book: ${count(unseen.length - fresh.length, 'new picture')} and ${pick(waits.length - waiting, 'map that waits', 'maps that wait')} for ${waits.length - waiting === 1 ? 'its' : 'their'} check.`);
    if (!onlyWalls && (fresh.length || waiting)) {
      log(`Each map is then checked before it can be shown, sent as ${1 + QUARTERS.length} images. What is found on it for the DM is painted over and the map checked again, up to ${CHECKS} checks in all. ${pick(waiting, 'map waits', 'maps wait')} for that from before.`);
    }
    if (corrections.size) {
      log(`Corrected by hand: ${count(corrections.size, 'picture')}, ${[...corrections.keys()].filter((hash) => !found.has(hash)).length} of them not among the pictures of this run.`);
    }
    const nameOf = ({ number }: Found) => `Picture ${number} of ${total}`;
    /**
     * Tells whether others are surely the same map as this one, given as it is stored. It has to be seen on the
     * pictures themselves. What is black at the edge is white in those from PDFs but not in files, so this one
     * is compared with each in the way of that one.
     */
    function comparerOf(stored: Canvas, area: Part | null): (other: MapRow, isSame?: (one: Canvas, other: Canvas) => boolean) => Promise<boolean> {
      const ways = new Map<boolean, { look: Look; canvas: Canvas }>();
      const as = (inPdf: boolean) => {
        let way = ways.get(inPdf);
        if (!way) {
          const canvas = mapIn(inPdf ? whiten(resized(stored, stored.width, stored.height)) : stored, area);
          ways.set(inPdf, (way = { canvas, look: lookOf(canvas) }));
        }
        return way;
      };
      return async (other, isSame = (one, another) => sameMap(one, another)) => {
        const at = found.get(other.hash);
        if (!at) return false;
        const { look, canvas } = as(other.inPdf);
        // What does not even look alike in small need not be read.
        return alike(other, look) && isSame(canvas, mapIn(await source.canvas(at), other.area));
      };
    }
    /** As a person put it right. */
    const corrected = (row: MapRow): Told => {
      const { grid, feet = row.feet, use } = corrections.get(row.hash) ?? {};
      return { ...row, gridGiven: grid !== undefined, pictureGiven: use === 'picture', feet };
    };
    /** By a map without squares of its own that are known: the picture that surely is the same map and has some. */
    const sizedBy = new Map<string, NonNullable<Shown['sizedBy']>>();
    const compared = new Map<string, boolean>();
    /** What two pictures are compared by. A hash stands for its pixels. */
    const pairOf = (row: MapRow, by: MapRow) => hashOf(Buffer.from(settled([COMPARING, row.hash, row.area, by.hash, by.area, by.width, by.grid, corrections.get(by.hash)?.grid ?? null])));
    /** Finds out which picture gives a map its squares, if it needs one. One that is not there now counts if both were compared before. */
    async function size(row: MapRow): Promise<void> {
      const before = row.shown?.sizedBy ?? sizedBy.get(row.hash);
      sizedBy.delete(row.hash);
      if (isSized(corrected(row))) return;
      let isSame: ReturnType<typeof comparerOf> | undefined;
      // What a person gave first.
      const others = [...rows.values()].filter((other) => other.hash !== row.hash && other.isMap && isSized(corrected(other))).sort((a, b) => Number(corrected(b).gridGiven) - Number(corrected(a).gridGiven));
      for (const by of others) {
        const pair = pairOf(row, by);
        let isIt = compared.get(pair);
        if (isIt === undefined && !found.has(by.hash)) isIt = before?.of === by.hash && before.for === pair;
        if (isIt === undefined) {
          try {
            isSame ??= comparerOf(await source.canvas(found.get(row.hash)!, true), row.area);
          } catch (error) {
            return failed(nameOf(found.get(row.hash)!), error);
          }
          try {
            isIt = await isSame(by, (one, another) => sameSquares(one, another, { grid: by.grid!, width: by.width }));
          } catch (error) {
            failed(nameOf(found.get(by.hash)!), error);
            isIt = false;
          }
          compared.set(pair, isIt);
        }
        if (isIt) return void sizedBy.set(row.hash, { of: by.hash, for: pair });
      }
    }
    /** The feet that a person gave a map count more than those of another. */
    const told = (row: MapRow) => {
      const by = rows.get(sizedBy.get(row.hash)?.of ?? '');
      const feet = corrections.get(row.hash)?.feet;
      return [by ? [{ ...corrected(by), ...(feet !== undefined && { feet }) }] : [], corrected(row), usual.get(row.hash)] as const;
    };
    const squaresNow = (row: MapRow) => squaresOf(...told(row));
    /** Which look alike, once nothing more is read of them. */
    let groups: MapRow[][] | undefined;
    const alikes = (row: MapRow) => (groups ??= versionsOf([...rows.values()])).find((versions) => versions.some(({ hash }) => hash === row.hash)) ?? [row];
    const walls = createWalls({
      rows, found, save, signal, log,
      plain: async (picture, area) => workOf(picture.hash, await source.canvas(picture), area).canvas,
      comparer: async (picture, area) => {
        const isSame = comparerOf(await source.canvas(picture, true), area);
        return (other, isBesideGrid) => {
          const grids = isBesideGrid ? [other, rows.get(picture.hash)].flatMap((row) => (row?.grid ? [{ grid: row.grid, width: row.width }] : [])) : [];
          return isSame(other, (one, another) => sameMap(one, another, grids));
        };
      },
      isShown: (row) => row.used && row.isMap && row.clean && row.shown !== null,
      squares: (row) => {
        const squares = squaresNow(row);
        return typeof squares === 'string' ? undefined : squares;
      },
      drawn: (row) => drawnOn(...told(row)),
      versions: alikes,
      isRefused: (hash) => corrections.get(hash)?.walls === false,
      isSolid: (hash) => corrections.get(hash)?.walls === 'solid',
      givenBy,
      numberOf: (hash) => numbers.get(hash),
      pixels: ({ hash }) => works.get(hash),
      asking: () => asking(WALLS_PATIENCE_MS),
      link: async (row) => {
        rows.set(row.hash, row);
        if (!onlyCount) await store.saveMap(adventure, asStored(row));
      },
      keepWalls: async (row, made) => {
        const shown = { ...row.shown! };
        if (made) shown.walls = made;
        else delete shown.walls;
        rows.set(row.hash, { ...row, shown });
        if (!postponed.has(row.hash)) return store.saveWalls(adventure, row.hash, made, shown);
        await store.saveShown(adventure, row.hash, shown);
        postponed.delete(row.hash);
      },
      failed: (picture, error) => failed(nameOf(picture), error),
    });
    if (onlyCount) {
      if (onlyWalls) {
        // The run makes the copies first, and asks about what then can be shown.
        await showAll();
        walls.announce(await walls.places(true), atMost, gm.model);
        sayUses();
      }
      log('Only counted: nothing was sent and nothing was changed.');
      return failures ? 1 : 0;
    }
    for (const row of rows.values()) await store.saveMap(adventure, row);

    /** Keeps what was paid for, or ends the run: to ask on would be to pay for more that is lost. */
    async function save(row: MapRow): Promise<void> {
      rows.set(row.hash, row);
      for (let left = SAVES - 1; ; left--) {
        try {
          return await store.saveMap(adventure!, asStored(row));
        } catch (error) {
          if (!left) throw new Unsaved(kindOf(error));
          await new Promise((done) => setTimeout(done, saveWaitMs));
        }
      }
    }
    const asking = (patience = PATIENCE_MS): Asking => ({ provider, model: gm.model, signal: AbortSignal.any([signal, AbortSignal.timeout(patience)]), recordUsage: tokens.add });

    /** Whether a map that players may see, of those `among`, is surely this one. */
    async function isThere(stored: Canvas, area: Part | null, among: (row: MapRow) => boolean): Promise<boolean> {
      const isSame = comparerOf(stored, area);
      for (const other of rows.values()) if (other.used && other.isMap && other.clean && among(other) && (await isSame(other))) return true;
      return false;
    }

    let sent = 0;
    let later = 0;
    let looked = 0;
    let same = 0;
    async function look(picture: Found): Promise<void> {
      if (sent >= atMost) {
        later++;
        return;
      }
      let row: MapRow;
      try {
        const inPdf = picture.at !== undefined;
        const canvas = await source.canvas(picture, true);
        // The file is better than its copy in a document.
        if (inPdf && (await isThere(canvas, null, (other) => !other.inPdf))) {
          same++;
          return;
        }
        if (inPdf) whiten(canvas);
        const image = await forModel(canvas);
        sent++;
        const seen = await lookFirst(asking(), image, { adventure: name, file: picture.path });
        const { isMap, gridDrawn, feetPerSquare, place, description, playersMaySee } = seen;
        const area = inPdf && isMap ? areaOf(seen.area) : null;
        // From places in all of the picture to places in the part.
        const marks = area ? joined([{ part: { x: (-1_000 * area.x) / area.width, y: (-1_000 * area.y) / area.height, width: 1e6 / area.width, height: 1e6 / area.height }, marks: seen.marks }]) : seen.marks;
        const byHand = byHandOf(picture.hash, null);
        row = {
          hash: picture.hash, inPdf, used: true, isMap, gridDrawn, feet: feetPerSquare, place, description, area, marks: [byHand?.instead ? NOTHING : marks], byHand, clean: false, shown: null, floorPlan: null, planOf: null,
          forPlayers: isMap && playersMaySee && isEmpty(marks),
          ...measured(picture.hash, canvas, area),
        };
      } catch (error) {
        if (!signal.aborted) failed(nameOf(picture), error);
        return;
      }
      await save(row);
      log(`Looked at ${++looked} of ${Math.min(fresh.length, atMost)}.`);
    }

    interface Painted {
      canvas: Canvas;
      /** How many pieces of marks could not be painted out, and so may still be seen. */
      left: number;
    }
    /** The map as it is after the marks that a person gave, and then those of these looks, were painted out. */
    async function painted(row: MapRow, looks: MapRow['marks']): Promise<Painted> {
      const { canvas } = workOf(row.hash, await source.canvas(found.get(row.hash)!), row.area);
      let left = 0;
      for (const marks of [...(row.byHand ? [row.byHand] : []), ...looks]) left += await paintOut(canvas, marks, signal, squareOf(row));
      if (row.byHand?.copies) copyParts(canvas, row.byHand.copies);
      return { canvas, left };
    }
    /** Checks, and paints over what is found, until nothing is. Gives the picture if players may see it. */
    async function clean(start: MapRow): Promise<{ row: MapRow; work: Painted } | undefined> {
      // One of an earlier version of this command has no marks of its first look.
      let row = start.marks.length ? start : { ...start, marks: [NOTHING] };
      const work = await painted(row, row.marks);
      const { canvas } = work;
      for (;;) {
        const images = [await forModel(canvas), ...(await Promise.all(QUARTERS.map((part) => forModel(canvas, part))))];
        const { playersMaySee, marks } = await lookAgain(asking(), images);
        row = { ...row, marks: [...row.marks, marks], clean: playersMaySee && isEmpty(marks) };
        await save(row);
        if (row.clean) return { row, work };
        if (!isOpen(row)) return undefined;
        work.left += await paintOut(canvas, marks, signal, squareOf(row));
      }
    }
    /** Makes the copy for players, unless it is there and would be the same. */
    async function show(row: MapRow, work?: Painted): Promise<void> {
      await size(row);
      const known = squaresNow(row);
      const squares = typeof known === 'string' ? undefined : known;
      const { shown } = row;
      const by = sizedBy.get(row.hash);
      // They are in squares, so they stay right as long as those do.
      const walls = shown?.walls && shown.columns === squares?.columns && shown.rows === squares.rows ? { walls: shown.walls } : {};
      let made: MapRow['shown'] = null;
      if (squares && !unpainted.has(row.hash)) {
        const { crop: [left, top] } = squares;
        // Only added where there is one, so that the other copies stay as they are.
        const from = hashOf(Buffer.from(settled([MAKING, works.get(row.hash), row.marks, squareOf(row), left, top, ...(row.byHand ? [row.byHand] : [])])));
        const isKept = shown?.from === from && (await stat(join(pictures, shown.file)).catch(() => null))?.isFile();
        if (isKept) made = { ...squares, ...(by && { sizedBy: by }), from, file: shown.file, ...walls };
        else {
          let bytes: Buffer | null = null;
          let kind = 'webp';
          if (!isMarked(row) && !row.inPdf && !left && !top) {
            // As it is, but for what a painter or a camera wrote into it.
            const own = await source.bytes(found.get(row.hash)!);
            bytes = withoutMetadata(own);
            kind = pictureOf(own)?.kind ?? kind;
          } else {
            const { canvas: whole, left: over } = work ?? (await painted(row, row.marks));
            if (over) unpainted.add(row.hash);
            else bytes = await withoutEdge(whole, [left, top]).encode('webp', 92);
          }
          if (bytes && bytes.length <= FILE_LIMITS.picture) {
            // When it is only counted no file is written, and nothing else asks for its name.
            made = { ...squares, ...(by && { sizedBy: by }), from, file: onlyCount ? '' : await keep(pictures, bytes, kind), ...walls };
            if (!onlyCount) copies.add(made.file);
          }
        }
      }
      rows.set(row.hash, { ...row, shown: made });
      if (made && !made.walls && (row.floorPlan || row.planOf !== null || givenBy(row.hash) !== undefined)) {
        if (!postponed.has(row.hash)) postponed.set(row.hash, shown);
        return;
      }
      postponed.delete(row.hash);
      if (!onlyCount) await store.saveMap(adventure!, { ...row, shown: made });
    }

    /** Makes the copies of all that players may see, and takes away the others. When it is only counted, nothing is written or stored. */
    async function showAll(): Promise<void> {
      for (const { hash } of [...rows.values()]) {
        if (signal.aborted) break;
        const row = rows.get(hash)!;
        if (!row.used) continue;
        try {
          // Again, as another version may have told the size of the squares since, or the copy may be gone.
          if (row.isMap && row.clean) {
            if (found.has(hash)) await show(row);
            continue;
          }
          // It may be asked about all the same, and its walls are made in its squares.
          if (row.isMap && found.has(hash)) await size(row);
          if (row.shown) {
            rows.set(hash, { ...row, shown: null });
            if (!onlyCount) await store.saveMap(adventure!, { ...row, shown: null });
          }
        } catch (error) {
          const at = found.get(hash);
          if (!signal.aborted) failed(at ? nameOf(at) : 'A picture', error);
        }
      }
    }

    /** The grid that was measured on a map or on another version, as the file with corrections has it. */
    function gridFor(row: MapRow): Grid | undefined {
      const { measured: by } = drawnOn(...told(row));
      const inFile = (n: number) => Number(((n * 1_000) / by!.width).toFixed(3));
      return by?.grid ? { size: inFile(by.grid.size), x: inFile(by.grid.x), y: inFile(by.grid.y) } : undefined;
    }
    /** Says which maps are held back, so that a person can tell the squares of them, and which are only to look at. */
    function sayUses(): void {
      const fit = [...rows.values()].filter(({ hash, used, isMap, clean: isClean }) => used && isMap && isClean && found.has(hash) && !unpainted.has(hash));
      const uses = new Map(fit.map((row) => [row.hash, squaresNow(row)]));
      const held = (why: HeldBack) => fit.filter(({ hash }) => uses.get(hash) === why).map(({ hash }) => numbers.get(hash));
      const [unknown, bare, large] = [held('no scale'), held('no squares'), held('too large')];
      const unsure = fit.filter(({ hash }) => uses.get(hash) === 'unconfirmed').map((row) => `number ${numbers.get(row.hash) ?? '?'}: "grid": ${JSON.stringify(gridFor(row))}`);
      const pictures = fit.filter(({ hash, shown }) => {
        const use = uses.get(hash);
        return shown && typeof use === 'object' && use.use === 'picture';
      });
      const numbersOf = (isGiven: boolean) => pictures.filter(({ hash }) => (corrections.get(hash)?.use === 'picture') === isGiven).map(({ hash }) => numbers.get(hash));
      const [unscaled, given] = [numbersOf(false), numbersOf(true)];
      if (unknown.length) log(`Held back: ${count(unknown.length, 'map')} with squares drawn whose size or feet nobody knows (${numbered(unknown)}). The README says how to give them by hand.`);
      if (bare.length) log(`Held back: ${count(bare.length, 'map')} for play on which no squares are drawn (${numbered(bare)}). The README says how to give them by hand.`);
      if (unsure.length) log(`Held back: ${count(unsure.length, 'map')} with lines that only code found, which may be something else, such as a floor of tiles. If they are its squares, confirm them as the README says with ${unsure.join('; ')}.`);
      if (large.length) log(`Held back: ${count(large.length, 'map')} with too many squares for a scene, or fewer than one (${numbered(large)}).`);
      if (unscaled.length) log(`Only to look at: ${count(unscaled.length, 'map')} without a scale for play (${numbered(unscaled)}).`);
      if (given.length) log(`Only to look at, as you said by hand: ${count(given.length, 'map')} (${numbered(given)}).`);
    }

    /** Those with marks for the DM that are there without them as well. */
    const spared = new Set<string>();
    async function check(maps: MapRow[]): Promise<void> {
      if (!maps.length || signal.aborted) return;
      log(`${count(maps.length, 'map')} to be checked.`);
      // Those that need no painting first, as a marked one may then turn out to be there without its marks.
      maps.sort((a, b) => Number(b.forPlayers) - Number(a.forPlayers) || signs(a) - signs(b));
      for (const [i, row] of maps.entries()) {
        if (signal.aborted) return;
        const at = found.get(row.hash)!;
        try {
          if (!row.forPlayers && (await isThere(await source.canvas(at, true), row.area, ({ hash }) => hash !== row.hash))) spared.add(row.hash);
          else {
            const cleaned = await clean(row);
            if (cleaned) await show(cleaned.row, cleaned.work);
          }
        } catch (error) {
          if (error instanceof Stopped) throw error;
          if (!signal.aborted) failed(nameOf(at), error);
        }
        if (!signal.aborted) log(`Checked ${i + 1} of ${maps.length}.`);
      }
    }
    const unchecked = () => [...rows.values()].filter((row) => isOpen(row) && found.has(row.hash) && isAsked(found.get(row.hash)!));

    if (!onlyWalls) {
      // The files first: what is in a PDF need not be looked at when it is among them.
      for (const picture of fresh) if (!picture.at && !signal.aborted) await look(picture);
      await check(unchecked().filter(({ inPdf, forPlayers }) => !inPdf && forPlayers));
      const tried = new Set([...rows.values()].filter(({ inPdf, forPlayers }) => !inPdf && forPlayers).map(({ hash }) => hash));
      for (const picture of fresh) if (picture.at && !signal.aborted) await look(picture);
      if (same) log(`Not looked at: ${count(same, 'picture')} in PDF files that ${same === 1 ? 'is' : 'are'} there as a file for players.`);
      if (later) log(`Left for a later run: ${count(later, 'picture')}.`);
      // One that just failed waits for the next run.
      await check(unchecked().filter(({ hash }) => !tried.has(hash)));
      if (spared.size) log(`Not painted over: ${count(spared.size, 'map')} that ${spared.size === 1 ? 'is there without its marks' : 'are there without their marks'}.`);
    }

    await showAll();

    if (!signal.aborted) {
      const unasked = await walls.places(onlyWalls);
      if (onlyWalls && !signal.aborted) {
        walls.announce(unasked, atMost, gm.model);
        await walls.ask(unasked.slice(0, atMost));
      }
    }
    await walls.make();
    const unwalled: string[] = [];
    for (const hash of [...postponed.keys()]) {
      const row = rows.get(hash)!;
      if (signal.aborted) rows.set(hash, asStored(row));
      else {
        const isMissing = walls.isMissing(row, postponed.get(hash)!);
        if (isMissing) unwalled.push(hash);
        const shown = isMissing ? null : row.shown;
        rows.set(hash, { ...row, shown });
        await store.saveShown(adventure, hash, shown);
        postponed.delete(hash);
      }
    }

    try {
      const had = await store.copies();
      for (const file of copies) if (COPY.test(file) && !had.has(file)) await rm(join(pictures, file), { force: true });
    } catch {
      // One that is left over does no harm: nothing leads to it.
    }

    const all = [...rows.values()].filter(({ used }) => used);
    const maps = all.filter(({ isMap }) => isMap);
    const offered = maps.filter(({ shown, clean: isClean }) => shown && isClean);
    log(`Kept: ${count(all.length, 'picture')}, ${maps.length} of them maps. ${count(offered.length, 'map')} can be shown, ${offered.filter(isMarked).length} of them painted over.`);
    numbers = await store.numbers(adventure);
    // One that was stopped did not find out of all of them.
    if (!signal.aborted) sayUses();
    if (unwalled.length) log(`Held back: ${count(unwalled.length, 'map')} whose walls could not be made for ${unwalled.length === 1 ? 'its' : 'their'} squares as they are now (${numbered(unwalled.map((hash) => numbers.get(hash)))}). That needs the picture that was asked about, or "walls": false (see the README).`);
    walls.report();
    const lost = maps.filter((row) => !row.clean && !isOpen(row)).length;
    if (unpainted.size) log(`Not shown: ${count(unpainted.size, 'map')} with marks that could not all be painted over.`);
    if (lost) log(`${count(lost, 'map')} could not be made fit for players, and will not be shown.`);
    if (failures) fail(`${count(failures, 'failure')}. Run the command again to try once more what failed; the rest is kept.`);
    if (signal.aborted) fail('Stopped. What was read is kept: run the command again to go on.');
    return failures || signal.aborted ? 1 : 0;
  } catch (error) {
    // Opening the database and reading the variables say what went wrong in words that quote nothing.
    fail(error instanceof Refused || !connection ? (error as Error).message : `The maps could not be read (${kindOf(error)}).`);
    return 1;
  } finally {
    for (const line of tokens.said()) log(line);
    await folder?.close().catch(() => {});
    await letGo?.().catch(() => {});
    await connection?.close().catch(() => {});
  }
}
