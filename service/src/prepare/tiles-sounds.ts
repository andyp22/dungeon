/**
 * The tiles and sounds that the user put into a scene, for players to see and hear. Checked against Foundry 13.351
 * (`common/documents/{tile,ambient-sound}.mjs`, `common/data/data.mjs`, `client/canvas/placeables/tile.mjs`, `dist/server/express.mjs`).
 * Nothing that could tell what they are goes along: no name, no flags, no path. What is strange is left out and counted, and spoils nothing else.
 */
import { MAP_LIMITS, MODULE_ID, type MapSound, type MapTile, SOUNDS, TILE_PICTURES, TILE_VIDEOS, soundSchema, tileSchema } from '@dungeon/shared';
import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { pictureOf, withoutMetadata } from '../maps/picture';
import type { Remark } from './findings';
import { writeWhole } from './kept';

/** Why a tile or a sound is not taken. */
export type WhyLeftOut =
  /** A tile that players do not see: it is hidden, or there is nothing of it. */
  | 'hidden'
  /** A sound that is switched off, or is heard nowhere for want of a radius or a volume. */
  | 'off'
  /** It lies beside the picture. */
  | 'outside'
  /** Its file is of a kind that is not used. */
  | 'kind'
  /** Its file is on the internet, or somewhere else than in the user's Foundry. */
  | 'elsewhere'
  /** It has no file, or that is gone. */
  | 'missing'
  | 'unreadable'
  | 'too large'
  /** What is in its file is not what the name says. */
  | 'content'
  /** An SVG that can do more than be looked at. */
  | 'unsafe'
  /** It has something that is not known here. */
  | 'odd'
  /** There are more than a map can have. */
  | 'too many';
export interface LeftOut {
  tiles: Partial<Record<WhyLeftOut, number>>;
  sounds: Partial<Record<WhyLeftOut, number>>;
}

interface Placed<Part extends { file: string }> {
  /** The file as the scene has it. It never leaves this command. */
  src: string;
  part: Omit<Part, 'file'>;
}
/** What is to be taken, if its files can be. */
export interface Found {
  tiles: Placed<MapTile>[];
  sounds: Placed<MapSound>[];
  leftOut: LeftOut;
}

const MEGABYTE = 1024 * 1024;
export const TILE_LIMITS = { picture: 20 * MEGABYTE, video: 100 * MEGABYTE, sound: 30 * MEGABYTE } as const;

const PICTURES: ReadonlySet<string> = new Set([...TILE_PICTURES, 'jpeg']);
const VIDEOS: ReadonlySet<string> = new Set(TILE_VIDEOS);
const AUDIO: ReadonlySet<string> = new Set(SOUNDS);

/** Where in the folders of Foundry a file is, by the address that a scene has of it. */
function addressOf(src: unknown): { path: string; extension: string } | { why: WhyLeftOut } {
  if (typeof src !== 'string' || !src) return { why: 'missing' };
  let path = src.replace(/[?#].*$/s, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    // A name with a percent sign, as it is.
  }
  // eslint-disable-next-line no-control-regex -- no name of a file has them
  if (/[:\\\u0000-\u001f]/.test(path) || path.startsWith('/') || path.split('/').includes('..')) return { why: 'elsewhere' };
  return { path, extension: /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '' };
}

/** Those that Foundry has a value for, as it lets some be empty. They are checked as a whole later. */
const chosen = (of: unknown, fields: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries((of ?? {})).filter(([field, value]) => fields.includes(field) && value !== null && value !== undefined));

const within = (value: unknown, least: number, most: number) => (typeof value === 'number' ? Math.min(most, Math.max(least, value)) : value);
/** Without the zero below zero. Foundry rounds the same fields, but a module or an old world may have left a part. */
const whole = (value: unknown) => (typeof value === 'number' ? Math.round(value) + 0 : value);
/** With these of its values changed, as far as it has them. */
const changed = (of: Record<string, unknown>, how: (value: unknown) => unknown, ...fields: string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(of).map(([field, value]) => [field, fields.includes(field) ? how(value) : value]));
/** Any other number of turns looks the same. */
const turned = (value: unknown) => (typeof value === 'number' ? ((value % 360) + 360) % 360 : value);

const rawTile = z.looseObject({
  x: z.number(), y: z.number(), width: z.number(), height: z.number(), hidden: z.boolean().default(false),
  texture: z.looseObject({ src: z.unknown(), tint: z.string().nullish() }), flags: z.record(z.string(), z.unknown()).default({}),
});
const rawSound = z.looseObject({
  x: z.number(), y: z.number(), radius: z.number(), hidden: z.boolean().default(false), path: z.unknown(),
  darkness: z.object({ min: z.number().nullish(), max: z.number().nullish() }).default({}), effects: z.record(z.string(), z.unknown()).default({}),
});
/** As far, and as many times as large, as the scheme of a map has it. */
const FARTHEST = 10_000;
const MOST_TIMES = 100;
const placedTile = tileSchema.omit({ file: true });
const placedSound = soundSchema.omit({ file: true });

const isOriginal = ({ flags }: z.infer<typeof rawTile>) => Boolean((flags[MODULE_ID] as { original?: unknown } | undefined)?.original);

/** Whether any of it is on the picture, as `Tile#bounds` has it: scaled and turned about its middle. */
function touches(x: number, y: number, tile: z.infer<typeof placedTile>, area: { width: number; height: number }): boolean {
  const { width, height, rotation = 0, texture: { scaleX = 1, scaleY = 1 } = {} } = tile;
  const turn = (rotation * Math.PI) / 180;
  const [wide, high] = [(width * Math.abs(scaleX)) / 2, (height * Math.abs(scaleY)) / 2];
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const [right, down] = [wide * cos + high * sin, wide * sin + high * cos];
  const [middleX, middleY] = [x + width / 2, y + height / 2];
  return middleX + right > 0 && middleY + down > 0 && middleX - right < area.width && middleY - down < area.height;
}

/**
 * What of the tiles and sounds of a scene, as `toObject` gives them, is for players. `area` is the picture in the scene: places are
 * from its corner. The original that `maps:prepare` put there is never taken, and not counted.
 */
export function tilesAndSoundsIn({ tiles, sounds }: { tiles: readonly unknown[]; sounds: readonly unknown[] }, area: { left: number; top: number; width: number; height: number }): Found {
  const found: Found = { tiles: [], sounds: [], leftOut: { tiles: {}, sounds: {} } };
  const leaveOut = (of: keyof LeftOut, why: WhyLeftOut) => void (found.leftOut[of][why] = (found.leftOut[of][why] ?? 0) + 1);

  const read = tiles.map((given) => rawTile.safeParse(given).data);
  // Also where the user laid it a second time.
  const originals = new Set(read.flatMap((tile) => (tile && isOriginal(tile) ? [tile.texture.src] : [])));
  for (const raw of read) {
    if (raw && originals.has(raw.texture.src)) continue;
    const why = ((): WhyLeftOut | undefined => {
      if (!raw) return 'odd';
      if (raw.hidden || raw.alpha === 0 || raw.width === 0 || raw.height === 0) return 'hidden';
      const address = addressOf(raw.texture.src);
      if ('why' in address) return address.why;
      const isVideo = VIDEOS.has(address.extension);
      const [x, y] = [raw.x - area.left, raw.y - area.top];
      const { data: part } = placedTile.safeParse({
        ...changed(changed(changed(chosen(raw, ['rotation', 'elevation', 'sort', 'alpha']), whole, 'sort'), turned, 'rotation'), (value) => within(value, -FARTHEST, FARTHEST), 'elevation'),
        x: whole(x),
        y: whole(y),
        ...Object.fromEntries((['width', 'height'] as const).map((side) => [side, raw[side] > 0 ? Math.max(1, Math.round(raw[side])) : raw[side]])),
        texture: {
          ...changed(changed(chosen(raw.texture, ['scaleX', 'scaleY', 'anchorX', 'anchorY', 'offsetX', 'offsetY', 'fit', 'alphaThreshold']), whole, 'offsetX', 'offsetY'), (value) => within(value, -MOST_TIMES, MOST_TIMES), 'scaleX', 'scaleY'),
          ...(raw.texture.tint && { tint: raw.texture.tint.toLowerCase() }),
        },
        ...(raw.occlusion ? { occlusion: chosen(raw.occlusion, ['mode', 'alpha']) } : {}),
        ...(raw.restrictions ? { restrictions: chosen(raw.restrictions, ['light', 'weather']) } : {}),
        ...(isVideo && raw.video ? { video: chosen(raw.video, ['loop', 'autoplay', 'volume']) } : {}),
      });
      if (!part) return 'odd';
      if (!touches(x, y, part, area)) return 'outside';
      if (!isVideo && !PICTURES.has(address.extension)) return 'kind';
      if (found.tiles.length === MAP_LIMITS.tiles) return 'too many';
      found.tiles.push({ src: raw.texture.src as string, part });
      return undefined;
    })();
    if (why) leaveOut('tiles', why);
  }

  for (const given of sounds) {
    const why = ((): WhyLeftOut | undefined => {
      const { data: raw } = rawSound.safeParse(given);
      if (!raw) return 'odd';
      if (raw.hidden || raw.radius === 0 || raw.volume === 0) return 'off';
      const address = addressOf(raw.path);
      if ('why' in address) return address.why;
      const [x, y] = [raw.x - area.left, raw.y - area.top];
      // One of another module may have any name, and Foundry has none for it here.
      const effects = Object.fromEntries((['base', 'muffled'] as const).flatMap((of) => {
        const { data } = soundSchema.shape.effects.safeParse({ [of]: changed(chosen(raw.effects[of], ['type', 'intensity']), whole, 'intensity') });
        return data ? [[of, data[of]]] : [];
      }));
      const { data: part } = placedSound.safeParse({
        ...chosen(raw, ['volume', 'easing', 'walls', 'repeat']),
        x: whole(x),
        y: whole(y),
        radius: within(raw.radius, -1, FARTHEST),
        darkness: { min: raw.darkness.min ?? 0, max: raw.darkness.max ?? 1 },
        ...(Object.keys(effects).length && { effects }),
      });
      if (!part) return 'odd';
      if (x < 0 || y < 0 || x > area.width || y > area.height) return 'outside';
      if (!AUDIO.has(address.extension)) return 'kind';
      if (found.sounds.length === MAP_LIMITS.sounds) return 'too many';
      found.sounds.push({ src: raw.path as string, part });
      return undefined;
    })();
    if (why) leaveOut('sounds', why);
  }
  return found;
}

/** What stands before the drawing itself: a byte order mark, the XML declaration, comments and a document type. */
function drawingIn(text: string): string {
  let rest = text.replace(/^\ufeff/, '').trimStart();
  for (;;) {
    const end = rest.startsWith('<!--') ? '-->' : /^<(\?xml\s|!doctype\s)/i.test(rest) ? '>' : undefined;
    if (!end) return rest;
    const at = rest.indexOf(end);
    if (at < 0) return '';
    rest = rest.slice(at + end.length).trimStart();
  }
}

const INLINE = String.raw`#|data:image\/(png|jpe?g|gif|webp)[;,]`;
const UNSAFE = [
  // Entities and other ways to write a thing so that it is not seen here.
  /<!entity/i, /<!doctype[^>]*\[/i, /<\?(?!xml\s)/i, /encoding\s*=\s*["'](?!utf-8|us-ascii|iso-8859-1)/i, /\\/, /\0/,
  /<([\w.-]+:)?(script|foreignobject|iframe|object|embed|audio|video|link|meta|base|handler|listener)(?![\w-])/i,
  // All that begins with `on` is an event, also where an animation sets it.
  /[\s"'/]on[a-z]+\s*=/i, /attributename\s*=\s*["']\s*(on|[\w:]*href)/i,
  // What is not in the file itself.
  /[\s"'/]src\s*=/i, new RegExp(String.raw`href\s*=(?!\s*["']\s*(${INLINE}))`, 'i'), new RegExp(String.raw`url\s*\((?!\s*["']?\s*(${INLINE}))`, 'i'), /image-set\s*\(/i, /@import/i,
];
const NAMED: Record<string, string> = { quot: '"', apos: '\'', lt: '<', gt: '>', amp: '&' };
/** As an XML reader takes what is written by its number or name. */
const decoded = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([a-f0-9]{1,6})|(quot|apos|lt|gt|amp));/gi, (_all, number?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name.toLowerCase()] ?? '';
  const code = hex ? parseInt(hex, 16) : Number(number);
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

const SVG = 'http://www.w3.org/2000/svg';
/** What may be in a drawing besides: links within it, and what editors write for themselves. A browser does nothing with that. */
const INERT = new RegExp(`^(${[
  String.raw`http://www\.w3\.org/(1999/xlink|XML/1998/namespace|2000/xmlns/|1999/02/22-rdf-syntax-ns#)`, String.raw`http://(creativecommons\.org/ns#|web\.resource\.org/cc/)`, String.raw`http://purl\.org/dc/(elements/1\.1|terms)/`,
  String.raw`http://www\.inkscape\.org/namespaces/inkscape`, String.raw`http://(sodipodi|inkscape)\.sourceforge\.net/DTD/sodipodi-0\.dtd`, String.raw`http://ns\.adobe\.com/[\w./-]*`, String.raw`http://www\.bohemiancoding\.com/sketch/ns`, String.raw`http://www\.serif\.com/`,
].join('|')})$`);
const DENIED = new Set(['src', 'srcset', 'srcdoc', 'action', 'formaction', 'ping', 'data', 'poster', 'background']);

const NAME = String.raw`[\w.-]+(?::[\w.-]+)?`;
const VALUE = String.raw`"[^"<]*"|'[^'<]*'`;
const ATTRIBUTE = new RegExp(String.raw`\s(${NAME})\s*=\s*(${VALUE})`, 'g');
const PART = new RegExp(String.raw`<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|</(${NAME})\s*>|<(${NAME})((?:\s+${NAME}\s*=\s*(?:${VALUE}))*)\s*(/?)>|[^<]+`, 'y');

/** Whether all its elements and attributes are of SVG, or do nothing. Read as strictly as browsers read XML, and what does not fit in is refused. */
function isOnlySvg(drawing: string): boolean {
  const open: { name: string; spaces: ReadonlyMap<string, string> }[] = [];
  let isBegun = false;
  for (let at = 0; at < drawing.length; at = PART.lastIndex) {
    PART.lastIndex = at;
    const found = PART.exec(drawing);
    if (!found) return false;
    const [part, closed, name, attributes = '', alone] = found;
    if (closed) {
      if (open.pop()?.name !== closed) return false;
    } else if (name) {
      if (!open.length && isBegun) return false;
      isBegun = true;
      const given = [...attributes.matchAll(ATTRIBUTE)].map(([, key = '', value = '']) => [key, decoded(value.slice(1, -1)).trim()] as const);
      const spaces = new Map(open.at(-1)?.spaces ?? [['xml', 'http://www.w3.org/XML/1998/namespace'], ['xmlns', 'http://www.w3.org/2000/xmlns/']]);
      for (const [key, value] of given) if (key === 'xmlns' || key.startsWith('xmlns:')) spaces.set(key.slice(6), value);
      const spaceOf = (of: string) => spaces.get(of.includes(':') ? of.slice(0, of.indexOf(':')) : '') ?? '';
      if (spaceOf(name) !== SVG && !INERT.test(spaceOf(name))) return false;
      // One without a prefix is of its element.
      if (!given.every(([key]) => (key.includes(':') ? spaceOf(key) === SVG || INERT.test(spaceOf(key)) : !DENIED.has(key.toLowerCase())))) return false;
      if (!alone) open.push({ name, spaces });
    } else if (!part.startsWith('<') && !open.length && part.trim()) return false;
  }
  return isBegun && !open.length;
}

/** Whether an SVG is a drawing and nothing more: it runs nothing and asks for no other file. When in doubt it is not. */
export function isSafeSvg(bytes: Buffer): boolean {
  const text = bytes.toString('utf8');
  const drawing = drawingIn(text);
  if (!/^<([\w.-]+:)?svg[\s/>]/.test(drawing) || !isOnlySvg(drawing)) return false;
  const read = decoded(text);
  return !UNSAFE.some((sign) => sign.test(text) || sign.test(read));
}

const has = (bytes: Buffer, at: number, text: string) => bytes.toString('latin1', at, at + text.length) === text;
const isAvif = (bytes: Buffer) => has(bytes, 4, 'ftyp') && /avi[fs]/.test(bytes.toString('latin1', 8, 64));
const isMp4 = (bytes: Buffer) => has(bytes, 4, 'ftyp') && !isAvif(bytes);
const isWebm = (bytes: Buffer) => has(bytes, 0, '\x1a\x45\xdf\xa3');
const isOgg = (bytes: Buffer) => has(bytes, 0, 'OggS');
/** By how a file begins. An MP3 begins with its words, or with the eleven bits of a frame that has a layer. */
const BEGINS: Record<string, (bytes: Buffer) => boolean> = {
  gif: (bytes) => has(bytes, 0, 'GIF87a') || has(bytes, 0, 'GIF89a'), avif: isAvif, webm: isWebm, mp4: isMp4, m4a: isMp4, ogg: isOgg, opus: isOgg,
  mp3: (bytes) => has(bytes, 0, 'ID3') || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0 && ((bytes[1] ?? 0) & 0x06) !== 0),
  wav: (bytes) => has(bytes, 0, 'RIFF') && has(bytes, 8, 'WAVE'), flac: (bytes) => has(bytes, 0, 'fLaC'),
};

/** The file as players may have it, and its kind. A picture goes by what it is and not by what it is called, as browsers do. */
function checked(bytes: Buffer, extension: string): { bytes: Buffer; kind: string } | { why: WhyLeftOut } {
  if (extension === 'svg') return isSafeSvg(bytes) ? { bytes, kind: 'svg' } : { why: 'unsafe' };
  if (PICTURES.has(extension)) {
    const picture = pictureOf(bytes);
    const clean = picture && withoutMetadata(bytes);
    if (picture && clean) return { bytes: clean, kind: picture.kind };
    const kind = ['gif', 'avif'].find((each) => BEGINS[each]?.(bytes));
    return kind ? { bytes, kind } : { why: 'content' };
  }
  return BEGINS[extension]?.(bytes) ? { bytes, kind: extension } : { why: 'content' };
}

/** The files of a Foundry, and of no other place. */
export interface FoundryFolders {
  /** Where it is installed. */
  appPath: string;
  /** Its user data folder, which holds `Data`. */
  dataPath: string;
}

/** Nothing if there is no such thing. */
const real = (path: string) => realpath(path).catch((error: NodeJS.ErrnoException) => {
  if (['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'EINVAL'].includes(error.code ?? '')) return undefined;
  throw error;
});

/** Looked for where Foundry does, in that order: what comes with it goes before what the user has. */
async function fileAt(path: string, { appPath, dataPath }: FoundryFolders): Promise<{ file: string; size: number } | { why: WhyLeftOut }> {
  for (const root of [join(appPath, 'resources', 'app', 'public'), join(appPath, 'public'), join(dataPath, 'Data')]) {
    const [folder, file] = [await real(root), await real(join(root, path))];
    if (!folder || !file) continue;
    const { size, ...entry } = await stat(file).then((stats) => ({ size: stats.size, isFile: stats.isFile() }));
    if (!entry.isFile) continue;
    const from = relative(folder, file);
    // A link can lead anywhere.
    return from === '..' || from.startsWith(`..${sep}`) || isAbsolute(from) ? { why: 'elsewhere' } : { file, size };
  }
  return { why: 'missing' };
}

/** Copies a file into the folder, if it may be taken. */
async function keep(src: string, of: keyof LeftOut, folder: string, foundry: FoundryFolders): Promise<{ file: string } | { why: WhyLeftOut }> {
  const address = addressOf(src);
  if ('why' in address) return address;
  const { path, extension } = address;
  let bytes: Buffer;
  try {
    const there = await fileAt(path, foundry);
    if ('why' in there) return there;
    if (there.size > TILE_LIMITS[of === 'sounds' ? 'sound' : VIDEOS.has(extension) ? 'video' : 'picture']) return { why: 'too large' };
    bytes = await readFile(there.file);
  } catch {
    return { why: 'unreadable' };
  }
  const safe = checked(bytes, extension);
  if ('why' in safe) return safe;
  const file = `${createHash('sha256').update(safe.bytes).digest('hex')}.${safe.kind}`;
  const target = join(folder, file);
  const before = await stat(target).catch(() => undefined);
  // Not in the `catch` above: a full disk is no fault of the file.
  if (before?.size !== safe.bytes.length) await writeWhole(target, safe.bytes);
  return { file };
}

/**
 * Keeps a copy of each file in `folder`, by what is in it, and gives the tiles and sounds as `Prepared.scene` has them. A list
 * that would be empty is not there, so that a map without them stays what it was. Rejects only if a copy cannot be written.
 */
export async function keepFiles({ tiles, sounds, leftOut }: Found, { folder, ...foundry }: FoundryFolders & { folder: string }): Promise<{ tiles?: MapTile[]; sounds?: MapSound[]; leftOut: LeftOut }> {
  const counts: LeftOut = { tiles: { ...leftOut.tiles }, sounds: { ...leftOut.sounds } };
  async function kept<Part extends { file: string }>(of: keyof LeftOut, parts: readonly Placed<Part>[]) {
    const known = new Map<string, Awaited<ReturnType<typeof keep>>>();
    const taken: (Omit<Part, 'file'> & { file: string })[] = [];
    // One at a time: the files can be large.
    for (const { src, part } of parts) {
      const result = known.get(src) ?? (await keep(src, of, folder, foundry));
      known.set(src, result);
      if ('why' in result) counts[of][result.why] = (counts[of][result.why] ?? 0) + 1;
      else taken.push({ file: result.file, ...part });
    }
    return taken;
  }
  const [withTiles, withSounds] = [await kept<MapTile>('tiles', tiles), await kept<MapSound>('sounds', sounds)];
  return { ...(withTiles.length && { tiles: withTiles }), ...(withSounds.length && { sounds: withSounds }), leftOut: counts };
}

/** What is to be said of those that were left out. */
export const remarksOf = ({ tiles, sounds }: LeftOut): Remark[] =>
  ([['tile', tiles], ['sound', sounds]] as const).flatMap(([what, counts]) => (Object.entries(counts) as [WhyLeftOut, number][]).map(([why, count]) => ({ kind: 'not taken', what, why, count }) as const));

const DAY_MS = 24 * 60 * 60 * 1_000;
const KEPT = new RegExp(`^[a-f0-9]{64}\\.(${[...new Set([...TILE_PICTURES, ...TILE_VIDEOS, ...SOUNDS])].join('|')})$`);

/** Removes what was kept here by `keepFiles` and is not among those that are used, once it is a day old. One that cannot be removed stays until the next time. */
export async function clearFiles(folder: string, used: ReadonlySet<string>): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !KEPT.test(entry.name) || used.has(entry.name)) continue;
    const path = join(folder, entry.name);
    const stats = await stat(path).catch(() => undefined);
    if (stats && Date.now() - stats.mtimeMs > DAY_MS) await rm(path, { force: true }).catch(() => {});
  }
}
