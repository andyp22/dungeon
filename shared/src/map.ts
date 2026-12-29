import { z } from 'zod';

/** The largest map that is made into a scene. */
export const MAP_LIMITS = { squares: 200, walls: 20_000, lights: 500, minGrid: 50, maxGrid: 300 } as const;

/** Under this folder of Foundry's `Data` the service puts the pictures, and nowhere else. */
export const MAPS_FOLDER = 'assets/claude-dungeon-master/maps';

/** The random name the service gave the copy of a picture. It says nothing of the map. */
export const mapFileSchema = z.string().regex(/^[a-f0-9]{32}\.(png|jpg|webp)$/);

const pixel = z.int().min(-100_000).max(100_000);

/**
 * What a scene of a map is made of. Every player's client is sent all of it, so it holds no name,
 * description or other words. Places and sizes are in pixels of the scene, the range of a light in squares.
 */
export const mapSceneSchema = z.strictObject({
  file: mapFileSchema,
  width: z.int().min(1).max(MAP_LIMITS.squares * MAP_LIMITS.maxGrid),
  height: z.int().min(1).max(MAP_LIMITS.squares * MAP_LIMITS.maxGrid),
  gridSize: z.int().min(MAP_LIMITS.minGrid).max(MAP_LIMITS.maxGrid),
  walls: z.array(z.strictObject({
    c: z.tuple([pixel, pixel, pixel, pixel]),
    /** `object`: the outline of something that hides what is behind it, and can be walked past. */
    kind: z.enum(['wall', 'door', 'window', 'object']),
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
});
export type MapScene = z.infer<typeof mapSceneSchema>;
