/**
 * A scene that the user drew on, from the way Foundry has it to the one in which maps are kept here. Checked against
 * Foundry 13.351 (`common/documents/{scene,wall,ambient-light,drawing}.mjs`, `common/data/data.mjs`).
 */
import { MAP_LIMITS, MODULE_ID, type MapScene } from '@dungeon/shared';
import { z } from 'zod';
import { clipped } from '../maps/clip';
import type { Finding, FoundScene } from './findings';
import { type DrawnPlace, type NoteTexts, placesIn } from './places';
import type { DrawnLabel } from './rooms';
import { type DrawnWall, type SecretDoor, hideSecretDoors } from './secret-doors';
import { type Found, tilesAndSoundsIn } from './tiles-sounds';

/** Kept on each scene that `maps:prepare` makes, so that it is known by it and not by its name. */
export const madeFromSchema = z.object({
  /** Its number when the scene was made. */
  map: z.int(),
  hash: z.string(),
  /** The other versions for which it stands. */
  also: z.array(z.string()),
  /** The copy for players that it shows. */
  file: z.string(),
  /** That copy in the folder of the world, as Foundry is told of it. */
  picture: z.string(),
  width: z.number(),
  height: z.number(),
  gridSize: z.number(),
  /** What was cut off the picture at the left and at the top. */
  crop: z.tuple([z.number(), z.number()]),
});
export type MadeFrom = z.infer<typeof madeFromSchema>;

const flags = z.record(z.string(), z.unknown()).default({});
const senses = z.object({ light: z.number().nullish(), sight: z.number().nullish(), sound: z.number().nullish(), attenuation: z.boolean().nullish() });
const wallSchema = z.object({
  c: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  move: z.literal([0, 20]), sight: z.literal([0, 10, 20, 30, 40]), light: z.literal([0, 10, 20, 30, 40]), sound: z.literal([0, 10, 20, 30, 40]),
  dir: z.literal([0, 1, 2]), door: z.literal([0, 1, 2]), ds: z.literal([0, 1, 2]), threshold: senses.nullish(),
});
const set = z.number().nullish();
/** Foundry lets some be empty, and those that are count as not given. */
const lightSchema = z.object({
  x: z.number(), y: z.number(), rotation: z.number(), walls: z.boolean(), vision: z.boolean(), hidden: z.boolean(),
  config: z.object({
    negative: z.boolean().nullish(), priority: set, alpha: set, angle: set, bright: set, dim: set, color: z.string().nullish(), coloration: set,
    attenuation: set, luminosity: set, saturation: set, contrast: set, shadows: set,
    animation: z.object({ type: z.string().nullish(), speed: set, intensity: set, reverse: z.boolean().nullish() }), darkness: z.object({ min: set, max: set }),
  }),
});
const drawingSchema = z.object({ x: z.number(), y: z.number(), text: z.string().nullish(), shape: z.object({ width: z.number().nullish(), height: z.number().nullish() }) });
const sceneSchema = z.object({
  _id: z.string(), name: z.string(), width: z.number(), height: z.number(), padding: z.number(), flags,
  background: z.object({ src: z.string().nullish(), offsetX: z.number().default(0), offsetY: z.number().default(0), scaleX: z.number().default(1), scaleY: z.number().default(1), rotation: z.number().default(0) }),
  grid: z.object({ type: z.number(), size: z.number(), distance: z.number(), units: z.string() }),
  environment: z.object({ darknessLevel: z.number(), globalLight: z.object({ enabled: z.boolean(), darkness: z.object({ min: z.number().nullish(), max: z.number().nullish() }).nullish() }) }),
  walls: z.array(wallSchema), lights: z.array(lightSchema), drawings: z.array(drawingSchema),
  /** One of these that is not understood is left out, and the scene is read all the same. */
  tiles: z.array(z.unknown()), tokens: z.array(z.unknown()), sounds: z.array(z.unknown()), notes: z.array(z.unknown()), regions: z.array(z.unknown()),
});

export type { NoteTexts };

export interface SceneRead {
  id: string;
  name: string;
  /** Not there if `maps:prepare` did not make it. */
  made: MadeFrom | undefined;
  found: FoundScene;
  data: z.infer<typeof sceneSchema>;
}

const oursOf = (of: Record<string, unknown>) => (of[MODULE_ID] ?? {}) as Record<string, unknown>;
export const madeFrom = (data: unknown): MadeFrom | undefined => madeFromSchema.safeParse(oursOf((data as { flags?: Record<string, unknown> } | null)?.flags ?? {}).prepare).data;

/** Nothing if it is no scene of the Foundry that is known here. */
export function readScene(given: unknown): SceneRead | undefined {
  const { data } = sceneSchema.safeParse(given);
  if (!data) return undefined;
  const { background: { src, offsetX, offsetY, scaleX, scaleY, rotation }, grid } = data;
  return {
    id: data._id,
    name: data.name,
    made: madeFrom(data),
    found: {
      picture: src && !rotation ? { file: src, x: offsetX, y: offsetY, width: data.width * scaleX, height: data.height * scaleY } : undefined,
      grid: { square: grid.type === 1, size: grid.size, feet: /^(ft\.?|feet|foot|')$/i.test(grid.units.trim()) ? grid.distance : NaN },
      walls: data.walls.length,
      lights: data.lights.length,
      others: { tokens: data.tokens.length, drawings: data.drawings.filter(({ text }) => !text?.trim()).length },
    },
    data,
  };
}

/** As they are drawn, but for all that says nothing of how they work. */
type FullWall = DrawnWall & { light: number; sound: number; threshold?: { light: number | null; sight: number | null; sound: number | null; attenuation: boolean } };
const NORMAL: Omit<FullWall, 'c'> = { move: 20, sight: 20, light: 20, sound: 20, door: 0, ds: 0 };
const STATES = ['closed', 'open', 'locked'] as const;
/** The least that goes by how near one is (`CONST.WALL_SENSE_TYPES.PROXIMITY`). */
const BY_DISTANCE = 30;
/** As the scheme of a map has it. */
const FARTHEST = 10_000;
const between = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

type RawWall = z.infer<typeof wallSchema>;
/** Settings without effect are left out: a wall that differs from its neighbours by one of them would show where a secret door is. */
function wallOf({ move, sight, light, sound, dir, door, ds, threshold }: RawWall, c: DrawnWall['c']): FullWall {
  const near = (sense: 'light' | 'sight' | 'sound') => ({ light, sight, sound }[sense] >= BY_DISTANCE && threshold?.[sense] ? Math.min(FARTHEST, threshold[sense]) : null);
  const limits = { light: near('light'), sight: near('sight'), sound: near('sound') };
  const isNear = Object.values(limits).some((limit) => limit !== null);
  return { c, move, sight, light, sound, ...(dir && { dir }), door, ds: door === 0 || (door === 2 && ds === 1) ? 0 : ds, ...(isNear && { threshold: { ...limits, attenuation: threshold?.attenuation === true } }) };
}

type MapWall = MapScene['walls'][number];
const asSent = ({ door, ds, ...wall }: FullWall): MapWall => ({ ...wall, ...(door !== 0 && { door: STATES[ds] }) }) as MapWall;

type Given<Values> = { [Field in keyof Values]?: NonNullable<Values[Field]> };
const given = <Values extends object>(values: Values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null && value !== undefined)) as Given<Values>;

type MapLight = MapScene['lights'][number];
function lightOf({ rotation, walls, vision, config }: z.infer<typeof lightSchema>, x: number, y: number): MapLight {
  const { animation: { type, ...how }, color, darkness: { min, max }, priority, dim, bright, coloration, ...all } = config;
  return {
    x, y, rotation, walls, vision,
    config: {
      ...given(all),
      ...(priority != null && { priority: between(priority, 0, 10_000) }),
      ...(coloration != null && { coloration: between(coloration, 0, 10) }),
      dim: between(dim ?? 0, 0, FARTHEST), bright: between(bright ?? 0, 0, FARTHEST), darkness: { min: min ?? 0, max: max ?? 1 },
      color: color?.toLowerCase() ?? null,
      // One of another module may have any name, and Foundry has none for it here.
      animation: { type: type && /^[a-zA-Z][a-zA-Z0-9]{0,19}$/.test(type) ? type : null, ...given(how) },
    },
  };
}

export interface Drawn {
  scene: Omit<MapScene, 'file' | 'picture'>;
  secretDoors: SecretDoor[];
  /** As they were drawn, with the secret doors in their places, to find the rooms by. */
  drawn: DrawnWall[];
  labels: DrawnLabel[];
  /** What the regions and notes mark, for the DM alone. */
  places: DrawnPlace[];
  /** The tiles and sounds, which are not in `scene` until their files are kept. */
  forPlayers: Found;
  findings: Finding[];
}

/** All places are from the corner of the picture, as a map is shown without a margin. `notes` is what the journal has for those of the scene. */
export function drawnIn({ data }: SceneRead, notes: NoteTexts = {}): Drawn {
  const { width, height, padding, background, grid: { size: gridSize }, environment: { darknessLevel, globalLight } } = data;
  // As `SquareGrid#calculateDimensions` and `Scene#getDimensions` have it.
  const margin = (side: number, off: number) => Math.ceil(padding * side * (1 / gridSize)) * gridSize - off;
  const [left, top] = [margin(width, background.offsetX), margin(height, background.offsetY)];

  const drawn = data.walls.flatMap((wall) => {
    const [x1, y1, x2, y2] = wall.c;
    const part = clipped({ x: x1 - left, y: y1 - top }, { x: x2 - left, y: y2 - top }, { x: 0, y: 0, width, height });
    if (!part) return [];
    const c = part.flatMap(({ x, y }) => [Math.round(x), Math.round(y)]) as [number, number, number, number];
    return c[0] === c[2] && c[1] === c[3] ? [] : [wallOf(wall, c)];
  });
  const [columns, rows] = [Math.round(width / gridSize), Math.round(height / gridSize)];
  const { walls, secretDoors, loose, shut } = hideSecretDoors(drawn, { gridSize, columns, rows, normal: NORMAL });
  const marked = placesIn(data, notes, { columns, rows, gridSize, left, top });

  const placed = data.lights.map((light) => ({ light, x: Math.round(light.x - left), y: Math.round(light.y - top) }));
  const shown = placed.filter(({ light }) => !light.hidden);
  const inside = shown.filter(({ x, y }) => x >= 0 && y >= 0 && x <= width && y <= height);
  const [hidden, outside] = [placed.length - shown.length, shown.length - inside.length];
  // Foundry turns it off when the scene is darker, or lighter, than it is meant for.
  const lit = globalLight.enabled && darknessLevel >= (globalLight.darkness?.min ?? 0) && darknessLevel <= (globalLight.darkness?.max ?? 1);

  return {
    scene: {
      width, height, gridSize, feet: 5,
      walls: walls.slice(0, MAP_LIMITS.walls).map(asSent),
      lights: inside.map(({ light, x, y }) => lightOf(light, x, y)),
      lit,
      ...(darknessLevel > 0 && { darkness: darknessLevel }),
    },
    secretDoors,
    drawn,
    labels: data.drawings.flatMap(({ text, x, y, shape }) => (text?.trim() ? [{ text, x: x - left + (shape.width ?? 0) / 2, y: y - top + (shape.height ?? 0) / 2 }] : [])),
    places: marked.places,
    forPlayers: tilesAndSoundsIn(data, { left, top, width, height }),
    findings: [...shut.map((at) => ({ kind: 'shut door', at }) as const), ...loose.map((at) => ({ kind: 'loose door', at }) as const), ...(hidden || outside ? [{ kind: 'lights', hidden, outside } as const] : []), ...(!lit && !inside.length ? [{ kind: 'dark' } as const] : []), ...marked.findings],
  };
}
