import { z } from 'zod';

/** The largest map that is made into a scene. One of 320 squares on a side is as quick in Foundry 13.351 as one of 100 (`spikes/phase8/large-scene.ts`). */
export const MAP_LIMITS = { squares: 320, walls: 20_000, lights: 500, tiles: 500, sounds: 200, minGrid: 50, maxGrid: 300 } as const;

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
const between = z.strictObject({ min: part, max: part }).refine(({ min, max }) => min <= max);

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
    darkness: between,
  }).partial().extend({ dim: distance, bright: distance }),
});

/** What a tile can show and a sound can play: those of Foundry 13.351 (`CONST.IMAGE_FILE_EXTENSIONS` and so on) that every browser can. */
export const TILE_PICTURES = ['png', 'jpg', 'webp', 'svg', 'gif', 'avif'] as const;
export const TILE_VIDEOS = ['webm', 'mp4'] as const;
export const SOUNDS = ['mp3', 'ogg', 'wav', 'flac', 'm4a', 'webm', 'opus'] as const;
/** As `mapFileSchema`: a random name that says nothing. */
export const tileFileSchema = z.string().regex(new RegExp(`^[a-f0-9]{32}\\.(${[...TILE_PICTURES, ...TILE_VIDEOS].join('|')})$`));
export const soundFileSchema = z.string().regex(new RegExp(`^[a-f0-9]{32}\\.(${SOUNDS.join('|')})$`));

const size = z.int().min(1).max(100_000);
const times = z.number().min(-100).max(100);

/** Something laid on the map, by the names and values of Foundry (`common/documents/tile.mjs`). What is left out is as Foundry has it. */
export const tileSchema = z.strictObject({
  file: tileFileSchema,
  x: pixel,
  y: pixel,
  width: size,
  height: size,
  rotation: angle.optional(),
  /** In feet. What is above a creature can fade for it. */
  elevation: z.number().min(-FARTHEST).max(FARTHEST).optional(),
  sort: z.int().optional(),
  alpha: part.optional(),
  texture: z.strictObject({
    scaleX: times, scaleY: times, anchorX: times, anchorY: times, offsetX: pixel, offsetY: pixel,
    fit: z.enum(['fill', 'contain', 'cover', 'width', 'height']),
    tint: color,
    alphaThreshold: part,
  }).partial().optional(),
  /** How it fades for who is under it (`CONST.OCCLUSION_MODES`): not at all, all of it, around them, as far as they see. */
  occlusion: z.strictObject({ mode: z.literal([0, 1, 3, 4]), alpha: part }).optional(),
  /** What it keeps off: light, as a roof does, and weather. */
  restrictions: z.strictObject({ light: z.boolean(), weather: z.boolean() }).optional(),
  video: z.strictObject({ loop: z.boolean(), autoplay: z.boolean(), volume: part }).optional(),
});
export type MapTile = z.infer<typeof tileSchema>;

/** Those of Foundry itself (`CONFIG.soundEffects`). */
const effect = z.strictObject({ type: z.enum(['lowpass', 'highpass', 'reverb']), intensity: z.int().min(1).max(10) });

/** A sound that is heard near its place, by the names and values of Foundry (`common/documents/ambient-sound.mjs`). */
export const soundSchema = z.strictObject({
  file: soundFileSchema,
  x: pixel,
  y: pixel,
  /** In feet. */
  radius: distance,
  volume: part,
  /** It is softer farther away. */
  easing: z.boolean().optional(),
  /** Walls keep it in. */
  walls: z.boolean().optional(),
  repeat: z.boolean().optional(),
  /** How dark the scene has to be for it. */
  darkness: between.optional(),
  effects: z.strictObject({ base: effect, muffled: effect }).partial().optional(),
});
export type MapSound = z.infer<typeof soundSchema>;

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
  /** Only those that players may see and hear. */
  tiles: z.array(tileSchema).max(MAP_LIMITS.tiles).optional(),
  sounds: z.array(soundSchema).max(MAP_LIMITS.sounds).optional(),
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
