import { z } from 'zod';

/** The largest map that is made into a scene. One of 320 squares on a side is as quick in Foundry 13.351 as one of 100 (`spikes/phase8/large-scene.ts`). */
export const MAP_LIMITS = { squares: 320, walls: 20_000, lights: 500, minGrid: 50, maxGrid: 300 } as const;

/** Under this folder of Foundry's `Data` the service puts the pictures, and nowhere else. */
export const MAPS_FOLDER = 'assets/claude-dungeon-master/maps';

/** The random name the service gave the copy of a picture. It says nothing of the map. */
export const mapFileSchema = z.string().regex(/^[a-f0-9]{32}\.(png|jpg|webp)$/);

const pixel = z.int().min(-100_000).max(100_000);
/** Where a wall is: its two ends, in pixels of the scene. */
export const wallPlaceSchema = z.tuple([pixel, pixel, pixel, pixel]);

/** `object`: the outline of something that hides what is behind it, and can be walked past. `secret`: a door that players see as wall. `locked`: one they see and cannot open. */
const wallKindSchema = z.enum(['wall', 'door', 'window', 'object', 'secret', 'locked']);
export type WallKind = z.infer<typeof wallKindSchema>;

/** As Foundry 13.351 has it (`CONST.WALL_SENSE_TYPES`): not at all, what lies behind a second one (a terrain wall), always, unless one is near, unless one is far. */
const stopsSchema = z.literal([0, 10, 20, 30, 40]);
/** Foundry sets no end to the ranges of walls and lights. In the units of the scene, which are feet on a map for play. */
const FARTHEST = 10_000;
const distance = z.number().min(0).max(FARTHEST);
const near = z.number().positive().max(FARTHEST).nullable();

/** A wall with settings of its own, by the names and values of Foundry. It has no secret door: players are sent it, and it would tell them. */
const drawnWallSchema = z.strictObject({
  c: wallPlaceSchema,
  move: z.literal([0, 20]),
  sight: stopsSchema,
  light: stopsSchema,
  sound: stopsSchema,
  /** From which side it stops anything: both, its left, its right. */
  dir: z.literal([0, 1, 2]).optional(),
  /** How near or far, for those that go by that. */
  threshold: z.strictObject({ light: near, sight: near, sound: near, attenuation: z.boolean() }).optional(),
  /** It is a door, and in which state. */
  door: z.enum(['closed', 'open', 'locked']).optional(),
});

const color = z.string().regex(/^#[a-f0-9]{6}$/);
const part = z.number().min(0).max(1);
const angle = z.number().min(0).max(360);
const change = z.number().min(-1).max(1);

/** A light with settings of its own, by the names and values of Foundry. What is left out is as Foundry has it. */
const drawnLightSchema = z.strictObject({
  x: pixel,
  y: pixel,
  rotation: angle.optional(),
  walls: z.boolean().optional(),
  vision: z.boolean().optional(),
  config: z.strictObject({
    angle,
    alpha: part,
    color: color.nullable(),
    /** Foundry has these ways to put its colour on what is there. */
    coloration: z.int().min(0).max(10),
    luminosity: part,
    attenuation: part,
    saturation: change,
    contrast: change,
    shadows: part,
    negative: z.boolean(),
    priority: z.int().min(0).max(10_000),
    animation: z.strictObject({
      /** One word, as Foundry names them. */
      type: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,19}$/).nullable(),
      speed: z.int().min(0).max(10).optional(),
      intensity: z.int().min(1).max(10).optional(),
      reverse: z.boolean().optional(),
    }),
    /** How dark the scene has to be for it. */
    darkness: z.strictObject({ min: part, max: part }).refine(({ min, max }) => min <= max),
  }).partial().extend({ dim: distance, bright: distance }),
});

/**
 * What a scene of a map is made of. Every player's client is sent all of it, so it holds no name,
 * description or other words. Places and sizes are in pixels of the scene, the `range` of a light in squares.
 * Walls and lights are of a kind that is known here, or have the settings that a person drew them with in Foundry.
 */
export const mapSceneSchema = z.strictObject({
  file: mapFileSchema,
  width: z.int().min(1).max(MAP_LIMITS.squares * MAP_LIMITS.maxGrid),
  height: z.int().min(1).max(MAP_LIMITS.squares * MAP_LIMITS.maxGrid),
  gridSize: z.int().min(MAP_LIMITS.minGrid).max(MAP_LIMITS.maxGrid),
  /** The side of a square in the world of the game. 5 if it is not given. */
  feet: z.number().min(1).max(1_000).optional(),
  walls: z.array(z.union([z.strictObject({ c: wallPlaceSchema, kind: wallKindSchema }), drawnWallSchema])).max(MAP_LIMITS.walls),
  lights: z.array(z.union([z.strictObject({ x: pixel, y: pixel, range: z.number().min(0).max(1_000), color, alpha: part }), drawnLightSchema])).max(MAP_LIMITS.lights),
  /** All of it can be seen without a light, as far as walls let one see. */
  lit: z.boolean(),
  /** How dark it is, from day (0) to night (1). Day if it is not given. */
  darkness: part.optional(),
  /** It is only to look at: it has no squares, and nobody stands or fights on it. */
  picture: z.literal(true).optional(),
  /** The square by which creatures are put on it when no place is given. */
  start: z.strictObject({ col: z.int().min(0).max(MAP_LIMITS.squares), row: z.int().min(0).max(MAP_LIMITS.squares) }).optional(),
});
export type MapScene = z.infer<typeof mapSceneSchema>;
export type MapWall = MapScene['walls'][number];
