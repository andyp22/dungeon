/**
 * The part of `maps.ts` that gives the maps walls: finds which maps to ask about, asks, and makes the walls
 * of the answers. One answer serves all versions that are surely the same picture, and each version keeps
 * which answer serves it, so that none is paid for twice. It prints counts only.
 */
import type { Canvas } from '@napi-rs/canvas';
import { MAP_LIMITS } from '@dungeon/shared';
import { Unsaved } from './failure';
import { type FloorPlan, floorPlanSchema, readFloorPlan } from './floor-plan';
import { type Asking, QUARTERS } from './look';
import type { Part } from './paint-out';
import { alike, forModel } from './picture';
import { type Found, hashOf } from './scan';
import { type Drawn, type MapRow, type ShownWalls, type Squares, isMarked } from './versions';
import { type Problem, buildWalls, carried } from './walls';

/** To be raised when walls are made in another way, so that all are made again. */
const MAKING = 8;
/** What the description of a map has if there is an inside to it. */
const INSIDE = /\b(rooms?|(bed|guard|store|throne|ball|court|tap|common)rooms?|chambers?|halls?|corridors?|dungeons?|keeps?|temples?|caves?|caverns?|tunnels?|houses?|inns?|towers?|buildings?|doors?|interiors?|floors?)\b/i;
const AT_ONCE = 3;
/** Measured on two maps: what one costs, and the least and the most that came out. */
const TOKENS = { in: 13_000, out: 10_000, least: 6_000, most: 13_400 };
const FAILED: Record<Exclude<Problem, 'no inside'>, string> = {
  'no rooms': 'without rooms',
  misplaced: 'with rooms that are not where they are drawn',
  'cut off': 'with most rooms closed off',
  leaks: 'with walls that let one through',
  doors: 'with doors that lead nowhere',
  'too many': 'with too many walls',
  hidden: 'with something hidden, so that they cannot be solid',
};

/** Whether two pictures can have the same shape. What is not even so need not be read. */
const isLike = (a: Pick<MapRow, 'width' | 'height'>, b: Pick<MapRow, 'width' | 'height'>) => Math.abs((a.width * b.height) / (a.height * b.width) - 1) < 0.02;

/** Why the walls of a map cannot be made of the answer of another picture, though a person said so. Their word is enough that both are the same map. */
export function whyNotFrom(map: MapRow, other: MapRow | undefined): string | undefined {
  if (other?.hash === map.hash) return 'it names itself';
  if (!other?.floorPlan) return 'that picture has no answer of its own in this adventure';
  return Math.abs((map.width * other.height) / (map.height * other.width) - 1) > 0.01 + 1e-9 ? 'that map has another shape' : undefined;
}

type Comparer = (other: MapRow, isBesideGrid?: boolean) => Promise<boolean>;

/** What the maps command knows, and does, that this needs. */
export interface WallsWork {
  /** By their hash, as they are now. */
  rows: Map<string, MapRow>;
  /** Those that are there. */
  found: ReadonlyMap<string, Found>;
  /** A map as it is worked on, before anything is painted over. */
  plain: (picture: Found, area: Part | null) => Promise<Canvas>;
  /** Tells of others whether they are surely the same map as this one, or but for the lines of a grid that is drawn on one of them. */
  comparer: (picture: Found, area: Part | null) => Promise<Comparer>;
  /** Whether it is shown to players. */
  isShown: (row: MapRow) => boolean;
  /** The squares that it has or would have in Foundry. None if it cannot be shown. */
  squares: (row: MapRow) => Squares | undefined;
  /** Its squares as they are drawn, and how much of it is cut off, whether or not it is shown. */
  drawn: (row: MapRow) => Drawn;
  /** The other versions that it may have. */
  versions: (row: MapRow) => MapRow[];
  /** Whether a person wants it without walls. */
  isRefused: (hash: string) => boolean;
  /** Whether a person said that its buildings are seen from the roof, and are solid. */
  isSolid: (hash: string) => boolean;
  /** The picture whose answer a person wants its walls made of. */
  givenBy: (hash: string) => string | undefined;
  /** By which a person finds it in the database. */
  numberOf: (hash: string) => number | undefined;
  /** Says from which pixels it is made. */
  pixels: (row: MapRow) => string | undefined;
  asking: () => Asking;
  /** Keeps what was paid for, or ends the run. */
  save: (row: MapRow) => Promise<void>;
  /** Keeps which answer serves a version. */
  link: (row: MapRow) => Promise<void>;
  /** Keeps the walls of a version, or takes them away. */
  keepWalls: (row: MapRow, walls: ShownWalls | null) => Promise<void>;
  failed: (picture: Found, error: unknown) => void;
  signal: AbortSignal;
  log: (line: string) => void;
}

/** A map to ask about. */
interface Place {
  /** The picture that shows it best. */
  picture: Found;
  area: Part | null;
  /** The version that the answer is kept with. No two places have the same. */
  kept: string;
  /** The versions that are shown and that it serves. */
  shown: string[];
}

/** Says by which numbers a person finds maps. It gives nothing away of what is on them. */
export const numbered = (all: (number | undefined)[]) => `${all.length === 1 ? 'number' : 'numbers'} ${all.map((n) => n ?? '?').join(', ')}`;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** In small they can be told apart by what is stored of them. But the edges of one in a PDF can be of another colour. */
const mayBe = (a: MapRow, b: MapRow) => isLike(a, b) && (a.inPdf !== b.inPdf || alike(a, b));

export function createWalls({ rows, found, plain, comparer, isShown, squares, drawn, versions, isRefused, isSolid, givenBy, numberOf, pixels, asking, save, link, keepWalls, failed, signal, log }: WallsWork) {
  const row = (hash: string) => rows.get(hash)!;
  /** Those that may be the same map as one that was asked about, which this run could not tell. */
  const doubtful = new Set<string>();
  /** Those that are too large to be worked on in their own squares, so that their answer gives no walls. */
  const unworkable = new Set<string>();
  /** Those with an answer that a picture is the same map as which has no row and is to have no walls. */
  const refusedAnswers = new Set<string>();

  const canHave = (map: MapRow) => found.has(map.hash) && isShown(map) && squares(map)?.use === 'play';
  const isSenseless = ({ floorPlan }: MapRow) => floorPlan !== null && !floorPlan.inside;
  /** The version with the answer that serves this one as far as code can tell, whether or not its picture is there. One that says that there are no rooms may itself be served by a better. Only this may be kept: a person can take back what they said. */
  const foundFor = (map: MapRow): MapRow | undefined => {
    const by = map.floorPlan ? map : map.planOf === null ? undefined : rows.get(map.planOf);
    if (!by?.floorPlan) return undefined;
    const better = isSenseless(by) && by.planOf !== null ? rows.get(by.planOf) : undefined;
    return better?.floorPlan?.inside ? better : by;
  };
  /** What a person said comes first. */
  const givenTo = (map: MapRow): MapRow | undefined => {
    const by = rows.get(givenBy(map.hash) ?? '');
    return whyNotFrom(map, by) === undefined ? by : undefined;
  };
  const servedBy = (map: MapRow): MapRow | undefined => givenTo(map) ?? foundFor(map);
  /** All that the answer of a version serves, or would if a person had not given one another. */
  const servedAlike = (by: MapRow) => [...rows.values()].filter((other) => servedBy(other)?.hash === by.hash || foundFor(other)?.hash === by.hash);
  /** A person wants it without walls, or another version that the same answer serves. */
  const isWithout = (map: MapRow): boolean => {
    return isRefused(map.hash) || [servedBy(map), foundFor(map)].some((by) => by !== undefined && (refusedAnswers.has(by.hash) || servedAlike(by).some(({ hash }) => isRefused(hash))));
  };
  const isInside = (map: MapRow) => versions(map).some(({ description, place }) => INSIDE.test(`${place}. ${description}`));
  const serve = async (hash: string, by: string) => {
    if (hash !== by && row(hash).planOf !== by) await link({ ...row(hash), planOf: by });
  };

  /** By their picture. Null for one that cannot be read, which is said once. */
  const comparers = new Map<string, Promise<Comparer | null>>();
  /** Whether a picture is surely the same map as a version. If it cannot be told, which of the two is to blame. */
  async function compare(picture: Found, area: Part | null, other: MapRow, isBesideGrid = false): Promise<boolean | 'picture' | 'other'> {
    let made = comparers.get(picture.hash);
    if (!made) {
      made = comparer(picture, area).catch((error: unknown) => {
        failed(picture, error);
        return null;
      });
      comparers.set(picture.hash, made);
    }
    const isSame = await made;
    if (!isSame) return 'picture';
    try {
      return await isSame(other, isBesideGrid);
    } catch (error) {
      failed(found.get(other.hash)!, error);
      return 'other';
    }
  }

  /** Finds the answer that serves a version, if there is one, and else whether one might. */
  async function findAnswer(version: MapRow): Promise<void> {
    let isDoubtful = false;
    for (const answered of [...rows.values()].filter(({ hash, floorPlan }) => floorPlan && hash !== version.hash)) {
      if (!isLike(answered, version)) continue;
      // With the other versions that it serves: one of them may be there when it is not, or be more like this one.
      const family = [answered, ...[...rows.values()].filter((map) => map.hash !== answered.hash && foundFor(map)?.hash === answered.hash)];
      let isMissed = !found.has(answered.hash) && mayBe(answered, version);
      for (const map of family) {
        const picture = found.get(map.hash);
        if (!picture) continue;
        const result = await compare(picture, map.area, version);
        if (result === true) return serve(version.hash, answered.hash);
        // It cannot be read, so nothing can be told of it at all.
        if (result === 'other') return void doubtful.add(version.hash);
        isMissed ||= result === 'picture' && mayBe(map, version);
      }
      isDoubtful ||= isMissed;
    }
    if (isDoubtful) doubtful.add(version.hash);
  }

  /**
   * Finds an answer with rooms for each that says that there are none, if both are of the same map. A model that sees a
   * grid can take a building for ground. Floors of one house are not mixed up by this, as each of those has rooms.
   */
  async function findBetter(): Promise<void> {
    const answered = [...rows.values()].filter(({ hash, isMap, floorPlan }) => floorPlan && isMap && found.has(hash));
    for (const map of answered.filter((one) => isSenseless(one) && foundFor(one)?.hash === one.hash)) {
      for (const better of answered.filter((one) => one.floorPlan?.inside && one.floorPlan.rooms.length && mayBe(one, map))) {
        if (signal.aborted) return;
        if ((await compare(found.get(map.hash)!, map.area, better, true)) !== true) continue;
        await serve(map.hash, better.hash);
        break;
      }
    }
  }

  /** Finds the answers that serve a picture without a row. Nothing can keep that, so it is found out each time. */
  async function refuseAnswersOf(picture: Found): Promise<void> {
    for (const map of [...rows.values()]) {
      const by = servedBy(map);
      if (signal.aborted) return;
      if (by && found.has(map.hash) && !refusedAnswers.has(by.hash) && (await compare(picture, null, map)) === true) refusedAnswers.add(by.hash);
    }
  }

  /** Finds which answer serves each map, and if `isAsking`, gives those that none does and that are to be asked about. */
  async function places(isAsking: boolean): Promise<Place[]> {
    const known = [...rows.values()].filter(({ hash, used, isMap }) => used && isMap && found.has(hash));
    const unserved = known.filter((map) => (canHave(map) || isRefused(map.hash) || isSolid(map.hash)) && !servedBy(map)).map(({ hash }) => hash);
    for (const hash of unserved) {
      if (signal.aborted) return [];
      await findAnswer(row(hash));
    }
    for (const picture of found.values()) if (isRefused(picture.hash) && !rows.has(picture.hash)) await refuseAnswersOf(picture);
    if (!isAsking) return [];
    const waiting = new Set(unserved.filter((hash) => canHave(row(hash)) && !servedBy(row(hash)) && isInside(row(hash))));
    const leftOut = [...waiting].filter((hash) => doubtful.has(hash));
    for (const hash of leftOut) waiting.delete(hash);

    const open: Place[] = [];
    /** Those of the places so far: none is asked about, or keeps an answer, a second time. */
    const taken = new Set<string>();
    const add = async (picture: Found, map?: MapRow, isAsked = true) => {
      if (taken.has(picture.hash) || !waiting.size) return;
      const shown = waiting.delete(picture.hash) ? [picture.hash] : [];
      // What is like one of them is one of them.
      const family: { picture: Found; area: Part | null; like?: MapRow | undefined }[] = [{ picture, area: map?.area ?? null, like: map }];
      for (const one of family) {
        for (const hash of [...waiting]) {
          if (signal.aborted) return;
          if (one.like && !isLike(one.like, row(hash))) continue;
          const result = await compare(one.picture, one.area, row(hash));
          if (result === 'picture') break;
          if (result === false) continue;
          waiting.delete(hash);
          if (result === 'other') continue;
          shown.push(hash);
          family.push({ picture: found.get(hash)!, area: row(hash).area, like: row(hash) });
        }
      }
      const kept = map ? map.hash : shown[0];
      if (!isAsked || !shown.length || !kept) return;
      for (const hash of [picture.hash, kept, ...shown]) taken.add(hash);
      open.push({ picture, area: map?.area ?? null, kept, shown });
    };
    // These first, with all that are the same map, so that none of those is asked about.
    for (const picture of found.values()) if (isRefused(picture.hash)) await add(picture, rows.get(picture.hash), false);
    // What may be the same as one that is not there or cannot be read is left out as well.
    for (const map of [...rows.values()].filter(({ hash }) => isRefused(hash))) {
      if (servedBy(map) || (found.has(map.hash) && (await comparers.get(map.hash)) !== null)) continue;
      for (const hash of [...waiting].filter((one) => mayBe(map, row(one)))) {
        waiting.delete(hash);
        doubtful.add(hash);
        leftOut.push(hash);
      }
    }
    const best = known.filter((map) => !servedBy(map) && !doubtful.has(map.hash)).sort((a, b) => b.width * b.height - a.width * a.height);
    for (const map of best.filter(isMarked)) await add(found.get(map.hash)!, map);
    // One in a PDF that is there as a file for players was never looked at, and may have marks.
    for (const picture of found.values()) if (picture.at && !rows.has(picture.hash)) await add(picture);
    for (const map of best.filter((other) => !isMarked(other))) await add(found.get(map.hash)!, map);
    if (leftOut.length) log(`Walls: ${count(leftOut.length, 'map')} ${leftOut.length === 1 ? 'was' : 'were'} left out, as ${leftOut.length === 1 ? 'it' : 'each'} may be a version of one that was asked about before, or that is to have no walls, and could not be compared with it now.`);
    return open;
  }

  /** A person says that the buildings are solid, of any version. */
  const areSolid = (map: MapRow) => servedAlike(map).some(({ hash }) => isSolid(hash));

  /** What the walls of a version depend on. */
  function from(map: MapRow, version: MapRow): string {
    const own = drawn(map);
    const { columns, rows: down, crop } = version.shown ?? {};
    return hashOf(Buffer.from(JSON.stringify([MAKING, map.hash, pixels(map), map.floorPlan && ordered(map.floorPlan), own.columns, own.crop, version.hash, pixels(version), columns, down, crop, ...(areSolid(map) ? ['solid'] : [])])));
  }

  /** Makes the walls of one map and gives those of its versions that need them. */
  async function build(map: MapRow, served: MapRow[]): Promise<void> {
    const stale = served.filter((version) => version.shown && version.shown.walls?.from !== from(map, version));
    if (!stale.length || !map.floorPlan) return;
    // They are made in the squares that are drawn, as its walls and doors are in proportion to those.
    const own = drawn(map);
    if (Math.max(own.columns, own.rows) > MAP_LIMITS.squares) return void unworkable.add(map.hash);
    const size = (map.width - own.crop[0]) / own.columns;
    const canvas = await plain(found.get(map.hash)!, map.area);
    const built = buildWalls(canvas, floorPlanSchema.parse(map.floorPlan), size, areSolid(map));
    for (const version of stale) {
      const { columns, rows: down, crop: [left, top] } = version.shown!;
      const theirs = (version.width - left) / columns;
      await keepWalls(version, {
        of: map.hash,
        from: from(map, version),
        ...('problem' in built ? built : carried(built, {
          across: ((version.width / map.width) * size) / theirs, down: ((version.height / map.height) * size) / theirs, left: left / theirs, top: top / theirs, columns, rows: down,
        })),
      });
    }
  }

  return {
    places,

    /** Says how many are asked about, and what that will cost. */
    announce(open: Place[], atMost: number, model: string): void {
      if (!open.length) return log('Walls: 0 maps to be asked about.');
      const now = Math.min(open.length, atMost);
      const [least, most] = [now * TOKENS.least, now * TOKENS.most];
      log(`Walls: ${count(open.length, 'map')} to be asked about${now < open.length ? `, at most ${now} of them in this run,` : ''} by ${model}, ${open.length === 1 ? 'once' : 'each once'} and sent as ${1 + QUARTERS.length} images. Expected: about ${now * TOKENS.in} tokens in and ${now * TOKENS.out} out (${least} to ${most}).`);
    },

    /** Asks about some at the same time. One that fails does not stop the others. */
    async ask(open: Place[]): Promise<void> {
      const lost: Unsaved[] = [];
      const left = [...open];
      let asked = 0;
      // The pictures of a PDF are only read one after the other.
      let reading: Promise<unknown> = Promise.resolve();
      const read = ({ picture, area }: Place) => {
        const images = reading.then(async () => {
          signal.throwIfAborted();
          const canvas = await plain(picture, area);
          return [await forModel(canvas), ...(await Promise.all(QUARTERS.map((part) => forModel(canvas, part))))];
        });
        reading = images.catch(() => {});
        return images;
      };
      const work = async () => {
        for (let next = left.shift(); next && !lost.length && !signal.aborted; next = left.shift()) {
          try {
            const floorPlan = await readFloorPlan(asking(), await read(next));
            await save({ ...row(next.kept), floorPlan });
            for (const hash of next.shown) await serve(hash, next.kept);
          } catch (error) {
            if (error instanceof Unsaved) lost.push(error);
            else if (!signal.aborted) failed(next.picture, error);
          }
          if (!signal.aborted && !lost.length) log(`Asked about ${++asked} of ${open.length}.`);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, work));
      // Those that were under way had been paid for, so they were waited for.
      if (lost[0]) throw new Unsaved(lost[0].kind, lost.length);
    },

    /**
     * Makes all walls that are not there yet or would be others now. It takes away only those that surely have no
     * answer any more or no place, and never any because something could not be read or compared. One that was
     * stopped does not know enough to do either.
     */
    async make(): Promise<void> {
      await findBetter();
      for (const map of rows.values()) {
        const by = givenTo(map);
        if (by && !found.has(by.hash) && canHave(map)) log(`Walls: number ${numberOf(map.hash) ?? '?'} is to have those of number ${numberOf(by.hash) ?? '?'}, which is not in this run or cannot be read. Until it is, its walls stay as they are.`);
      }
      for (const map of [...rows.values()].filter(({ hash, floorPlan }) => floorPlan && found.has(hash))) {
        if (signal.aborted) return;
        try {
          await build(map, [...rows.values()].filter((version) => servedBy(version)?.hash === map.hash && canHave(version) && !isWithout(version)));
        } catch (error) {
          if (!signal.aborted) failed(found.get(map.hash)!, error);
        }
      }
      for (const map of [...rows.values()]) {
        if (signal.aborted) return;
        if (!map.shown?.walls) continue;
        if (isWithout(map)) {
          await keepWalls(map, null);
          continue;
        }
        if (!found.has(map.hash)) continue;
        if (servedBy(map) ? !canHave(map) : !doubtful.has(map.hash)) await keepWalls(map, null);
      }
    },

    /**
     * Whether an answer serves a map, and yet its walls are not made for the squares that it has now. If a person gave it that
     * answer, and it `was` shown without walls in the same squares, it stays so until they can be made.
     */
    isMissing: (map: MapRow, was: MapRow['shown']): boolean => {
      const by = servedBy(map);
      const isAsBefore = was && !was.walls && map.shown && was.columns === map.shown.columns && was.rows === map.shown.rows && was.crop.every((n, i) => n === map.shown!.crop[i]);
      if (isAsBefore && givenTo(map)) return false;
      return by !== undefined && !unworkable.has(by.hash) && canHave(map) && !isWithout(map) && !map.shown?.walls;
    },

    /** Says how it went, if anything was ever asked. */
    report(): void {
      const made = [...rows.values()].flatMap(({ used, clean, shown }) => (used && clean && shown?.walls) || []);
      const without = [...rows.values()].filter((map) => map.used && map.clean && map.shown && isWithout(map)).length;
      if (!made.length && !without) return;
      const all = made.flatMap((walls) => ('problem' in walls ? [walls.problem] : []));
      const solid = made.filter((walls) => 'solid' in walls).length;
      const unmarked = made.filter((walls) => 'ways' in walls && walls.ways?.length).length;
      const problems = all.filter((problem) => problem !== 'no inside');
      const senseless = all.length - problems.length;
      const why = Object.entries(FAILED).flatMap(([problem, words]) => {
        const n = problems.filter((one) => one === problem).length;
        return n ? [`${n} ${words}`] : [];
      });
      log([
        `Walls and doors: ${count(made.length - all.length, 'map')} can be shown with them.`,
        ...(unmarked ? [`On ${unmarked} of them the DM is told of ways that the map does not show.`] : []),
        ...(solid ? [`${solid} of them ${solid === 1 ? 'has' : 'have'} buildings that are solid.`] : []),
        ...(problems.length ? [`${problems.length} failed the check and ${problems.length === 1 ? 'is' : 'are'} shown without (${why.join(', ')}).`] : []),
        ...(senseless ? [`${senseless} ${senseless === 1 ? 'has' : 'have'} no place for them.`] : []),
        ...(without ? [`${without} ${without === 1 ? 'is' : 'are'} shown without by hand.`] : []),
      ].join(' '));
      const closed = [...rows.values()].filter(({ used, clean, shown }) => used && clean && shown?.walls && 'problem' in shown.walls && shown.walls.problem === 'cut off');
      if (closed.length) log(`Those with most rooms closed off may be buildings that are seen from the roof: ${numbered(closed.map(({ hash }) => numberOf(hash)))}. The README says how to make them solid.`);
    },
  };
}

/** The same for the same answer: the database gives the keys of an object in another order. */
const ordered = ({ inside, rooms, doors }: FloorPlan) => [
  inside, rooms.map(({ outline, outdoors, label, plan }) => [outline.map(({ x, y }) => [x, y]), outdoors, label, plan]), doors.map(({ from: a, to: b, kind }) => [a.x, a.y, b.x, b.y, kind]),
];
