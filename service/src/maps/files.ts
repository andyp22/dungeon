/**
 * Reading the files of the map library. They are somebody else's work and are not trusted. A problem
 * names what is wrong and never quotes the file, which can be story text.
 */
import { MAP_LIMITS, type MapScene, SOUNDS, TILE_PICTURES, TILE_VIDEOS, type WallKind, mapSceneSchema, soundSchema, tileSchema } from '@dungeon/shared';
import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import { type Place, clipped } from './clip';
import { type Picture, pictureOf, withoutMetadata } from './picture';

/** A map cannot be used or shown. The message says why. */
export class MapProblem extends Error {}

const MEGABYTE = 1024 * 1024;
export const FILE_LIMITS = { export: 100 * MEGABYTE, picture: 50 * MEGABYTE, sidecar: 64 * 1024 } as const;

/** How far the shape of a picture may be from the size in squares that its sidecar gives. */
const SHAPE_TOLERANCE = 0.05;

/** The picture as players may be sent it. */
function cleaned(image: Buffer): Buffer {
  const clean = withoutMetadata(image);
  if (!clean) throw new MapProblem('Its picture is damaged');
  return clean;
}

const squares = z.number().min(1).max(MAP_LIMITS.squares);
const words = { description: z.string().trim().max(2_000), tags: z.array(z.string().trim().min(1).max(60)).max(30) };
const pictureSidecar = z.strictObject({ ...words, columns: squares, rows: squares });
/** An export has its size in it. */
const exportSidecar = z.strictObject({ ...words, columns: squares.optional(), rows: squares.optional() });

const point = z.looseObject({ x: z.number(), y: z.number() });
type Point = z.infer<typeof point>;
const polylines = z.array(z.array(point)).default([]);

/** Universal VTT, as Dungeondraft exports it. All places and the range of a light are in squares. */
const uvttSchema = z.looseObject({
  resolution: z.looseObject({
    map_origin: point.default({ x: 0, y: 0 }),
    map_size: z.looseObject({ x: squares, y: squares }),
    pixels_per_grid: z.number().positive().max(2_000),
  }),
  line_of_sight: polylines,
  objects_line_of_sight: polylines,
  /** Doors, and windows: those that do not block light. */
  portals: z.array(z.looseObject({ bounds: z.tuple([point, point]), closed: z.boolean().default(true) })).max(MAP_LIMITS.walls).default([]),
  environment: z.looseObject({ ambient_light: z.string().max(16).optional() }).optional(),
  lights: z
    .array(z.looseObject({ position: point, range: z.number().min(0).max(1_000), intensity: z.number().min(0).max(1_000).default(1), color: z.string().max(16).default('ffffff') }))
    .max(10_000)
    .default([]),
  image: z.string(),
});

export interface Described {
  description?: string;
  tags?: string[];
}

export interface MapData extends Described {
  columns: number;
  rows: number;
  picture: Picture;
  image: Buffer;
  /** The scene without the name of the copy of its picture, which it does not have yet. */
  scene: Omit<MapScene, 'file'>;
}

const wrongIn = (what: string, { issues }: z.ZodError) => {
  // The paths are of fields that are asked for. A name that is not asked for is content.
  const fields = [...new Set(issues.map(({ path }) => path.join('.')).filter(Boolean))].slice(0, 5);
  return new MapProblem(`${what} is wrong in: ${fields.join(', ') || 'fields that are not known'}`);
};

async function bytesOf(path: string, most: number, what: string): Promise<Buffer> {
  const { size } = await stat(path);
  if (size > most) throw new MapProblem(`${what} is too large`);
  return readFile(path);
}

async function jsonOf(path: string, most: number, what: string): Promise<unknown> {
  const text = (await bytesOf(path, most, what)).toString('utf8').replace(/^\ufeff/, '');
  try {
    return JSON.parse(text);
  } catch {
    // The parser's own message quotes the input.
    throw new MapProblem(`${what} is not valid JSON`);
  }
}

function read<Schema extends z.ZodType>(schema: Schema, value: unknown, what: string): z.infer<Schema> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw wrongIn(what, parsed.error);
  return parsed.data;
}

const described = ({ description, tags }: z.infer<typeof exportSidecar>): Described => ({
  ...(description && { description }),
  ...(tags.length && { tags }),
});

const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));
const gridFor = (pixelsPerSquare: number) => clamp(Math.round(pixelsPerSquare), MAP_LIMITS.minGrid, MAP_LIMITS.maxGrid);

/** `aarrggbb` as Dungeondraft writes a colour, or `rrggbb`. */
const colour = (written: string) => (/^([a-f0-9]{2})?[a-f0-9]{6}$/i.test(written) ? written.slice(-6).toLowerCase() : 'ffffff');
const bright = (written: string) => {
  const [red = 0, green = 0, blue = 0] = [0, 2, 4].map((at) => parseInt(colour(written).slice(at, at + 2), 16));
  return 0.299 * red + 0.587 * green + 0.114 * blue > 127;
};

function sceneOf(file: z.infer<typeof uvttSchema>): { columns: number; rows: number; scene: MapData['scene'] } {
  const { map_origin: origin, map_size: size, pixels_per_grid: pixels } = file.resolution;
  const gridSize = gridFor(pixels);
  const pixel = ({ x, y }: Place) => [Math.round((x - origin.x) * gridSize), Math.round((y - origin.y) * gridSize)] as const;
  const on = ({ x, y }: Point) => x >= origin.x && y >= origin.y && x <= origin.x + size.x && y <= origin.y + size.y;

  const walls: MapScene['walls'] = [];
  const wall = (from: Point, to: Point, kind: WallKind) => {
    // What is off the map was cut away with it.
    const part = clipped(from, to, { x: origin.x, y: origin.y, width: size.x, height: size.y });
    if (!part) return;
    const [[x1, y1], [x2, y2]] = [pixel(part[0]), pixel(part[1])];
    if (x1 === x2 && y1 === y2) return;
    if (walls.length === MAP_LIMITS.walls) throw new MapProblem(`It has more than ${MAP_LIMITS.walls} walls`);
    walls.push({ c: [x1, y1, x2, y2], kind });
  };
  for (const [lines, kind] of [[file.line_of_sight, 'wall'], [file.objects_line_of_sight, 'object']] as const) {
    for (const line of lines) line.slice(1).forEach((to, i) => wall(line[i] as Point, to, kind));
  }
  for (const { bounds: [from, to], closed } of file.portals) wall(from, to, closed ? 'door' : 'window');

  const lights = file.lights.filter(({ position }) => on(position)).map(({ position, range, intensity, color }) => {
    const [x, y] = pixel(position);
    return { x, y, range, color: `#${colour(color)}`, alpha: clamp(0.05 * intensity, 0, 1) };
  });
  if (lights.length > MAP_LIMITS.lights) throw new MapProblem(`It has more than ${MAP_LIMITS.lights} lights`);

  const ambient = file.environment?.ambient_light;
  return {
    columns: size.x,
    rows: size.y,
    scene: {
      width: Math.round(size.x * gridSize),
      height: Math.round(size.y * gridSize),
      gridSize,
      walls,
      lights,
      // A map without a light of its own would be black to those who carry none.
      lit: !lights.length || (ambient !== undefined && bright(ambient)),
    },
  };
}

/** A Universal VTT file, with its sidecar if it has one. */
export async function readExport(path: string, sidecar: string | undefined): Promise<MapData> {
  const file = read(uvttSchema, await jsonOf(path, FILE_LIMITS.export, 'It'), 'It');
  const base64 = file.image.replace(/\s/g, '');
  const image = /^[A-Za-z0-9+/]+={0,2}$/.test(base64) ? Buffer.from(base64, 'base64') : Buffer.alloc(0);
  const picture = pictureOf(image);
  if (!picture) throw new MapProblem('Its picture is not a PNG, JPEG or WebP picture');
  const words = sidecar === undefined ? {} : described(read(exportSidecar, await jsonOf(sidecar, FILE_LIMITS.sidecar, 'Its sidecar'), 'Its sidecar'));
  return { ...words, ...sceneOf(file), picture, image: cleaned(image) };
}

/** A plain picture, which has no walls, and its size in pixels. */
async function pictureAt(path: string): Promise<{ image: Buffer; picture: Picture }> {
  const image = await bytesOf(path, FILE_LIMITS.picture, 'It');
  const picture = pictureOf(image);
  if (!picture) throw new MapProblem('It is not a PNG, JPEG or WebP picture');
  return { image, picture };
}

/** The scene of a picture that is so many squares large. */
function flat({ image, picture }: { image: Buffer; picture: Picture }, columns: number, rows: number, { feet, picture: isPicture }: { feet?: number | undefined; picture?: boolean | undefined } = {}): Omit<MapData, keyof Described> {
  const gridSize = gridFor(picture.width / columns);
  const scene = { width: Math.round(columns * gridSize), height: Math.round(rows * gridSize), gridSize, ...(isPicture ? { picture: true as const } : feet !== undefined && { feet }), walls: [], lights: [], lit: true };
  return { columns, rows, picture, image: cleaned(image), scene };
}

/** A picture with the sidecar that says how large it is. */
export async function readPicture(path: string, sidecar: string): Promise<MapData> {
  const { image, picture } = await pictureAt(path);
  const about = read(pictureSidecar, await jsonOf(sidecar, FILE_LIMITS.sidecar, 'Its sidecar'), 'Its sidecar');
  const { columns, rows } = about;
  if (Math.abs((picture.width / picture.height) * (rows / columns) - 1) > SHAPE_TOLERANCE) {
    throw new MapProblem('The size in squares in its sidecar does not have the shape of the picture');
  }
  return { ...described(about), ...flat({ image, picture }, columns, rows) };
}

/** A picture whose size in squares is known: a painted map, or one of a book, whose edge can cut a square. With `picture` it is only to look at. */
export async function readSized(path: string, { columns, rows, ...how }: { columns: number; rows: number; feet?: number | undefined; picture?: boolean | undefined }): Promise<MapData> {
  return flat(await pictureAt(path), columns, rows, how);
}

/** The name of a file of a tile or a sound as `maps:collect` keeps it: by what is in it. */
const keptFile = (kinds: readonly string[]) => z.string().regex(new RegExp(`^[a-f0-9]{64}\\.(${kinds.join('|')})$`));

/** What goes with a picture, and nothing besides: every player is sent it. As it is stored, the files of its tiles and sounds have the names under which they are kept. */
export const preparedSceneSchema = mapSceneSchema.omit({ file: true, picture: true }).extend({
  tiles: z.array(tileSchema.extend({ file: keptFile([...TILE_PICTURES, ...TILE_VIDEOS]) })).max(MAP_LIMITS.tiles).optional(),
  sounds: z.array(soundSchema.extend({ file: keptFile(SOUNDS) })).max(MAP_LIMITS.sounds).optional(),
});

/** A picture with the scene that the user drew on it in Foundry. */
export async function readDrawnOn(path: string, { columns, rows }: { columns: number; rows: number }, scene: unknown): Promise<MapData> {
  const { image, picture } = await pictureAt(path);
  return { columns, rows, picture, image: cleaned(image), scene: read(preparedSceneSchema, scene, 'What was drawn on it') };
}
