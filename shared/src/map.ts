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

/**
 * What a scene of a map is made of. Every player's client is sent all of it, so it holds no name,
 * description or other words. Places and sizes are in pixels of the scene, the range of a light in squares.
 */
export const mapSceneSchema = z.strictObject({
  file: mapFileSchema,
  width: z.int().min(1).max(MAP_LIMITS.squares * MAP_LIMITS.maxGrid),
  height: z.int().min(1).max(MAP_LIMITS.squares * MAP_LIMITS.maxGrid),
  gridSize: z.int().min(MAP_LIMITS.minGrid).max(MAP_LIMITS.maxGrid),
  /** The side of a square in the world of the game. 5 if it is not given. */
  feet: z.number().min(1).max(1_000).optional(),
  walls: z.array(z.strictObject({
    c: wallPlaceSchema,
    /** `object`: the outline of something that hides what is behind it, and can be walked past. */
    /** `secret`: a door that players see as wall. `locked`: one they see and cannot open. */
    kind: z.enum(['wall', 'door', 'window', 'object', 'secret', 'locked']),
  })).max(MAP_LIMITS.walls),
  lights: z.array(z.strictObject({
    x: pixel,
    y: pixel,
    range: z.number().min(0).max(1_000),
    color: z.string().regex(/^#[a-f0-9]{6}$/),
    alpha: z.number().min(0).max(1),
  })).max(MAP_LIMITS.lights),
  /** All of it can be seen without a light, as far as walls let one see. */
  lit: z.boolean(),
  /** It is only to look at: it has no squares, and nobody stands or fights on it. */
  picture: z.literal(true).optional(),
  /** The square by which creatures are put on it when no place is given. */
  start: z.strictObject({ col: z.int().min(0).max(MAP_LIMITS.squares), row: z.int().min(0).max(MAP_LIMITS.squares) }).optional(),
});
export type MapScene = z.infer<typeof mapSceneSchema>;
