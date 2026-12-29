// Made-up maps for tests.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';

/** A chunk of a PNG. Nothing here checks its checksum. */
export function pngChunk(type: string, data: Buffer | string = ''): Buffer {
  const body = Buffer.from(data as Buffer);
  const chunk = Buffer.alloc(12 + body.length);
  chunk.writeUInt32BE(body.length, 0);
  chunk.write(type, 4, 'latin1');
  body.copy(chunk, 8);
  return chunk;
}

/** A PNG of that size in its structure; its pixels are not real. */
export function png(width = 1_400, height = 700, extra: Buffer[] = []): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', header), ...extra, pngChunk('IDAT', 'pixels'), pngChunk('IEND')]);
}

/** A segment of a JPEG: its marker, its length and what is in it. */
export function segment(marker: number, data: Buffer | string): Buffer {
  const body = Buffer.from(data as Buffer);
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

/** EXIF that says which way up the picture is, and in `words` what a camera or painter adds. */
export function exif(orientation: number, words = ''): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  return Buffer.concat([tiff, Buffer.from(words, 'latin1')]);
}
export const jpegExif = (orientation: number, words = '') => segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif(orientation, words)]));

/** Stands for the compressed pixels, with a stuffed byte and a restart marker as they hold. */
export const SCAN = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]);

export function jpeg(width = 1_400, height = 700, extra: Buffer[] = [], after: Buffer[] = []): Buffer {
  const frame = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(height, 1);
  frame.writeUInt16BE(width, 3);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), segment(0xe0, Buffer.from('JFIF\0\x01\x02\0\0\x01\0\x01\0\0', 'latin1')), ...extra,
    segment(0xc2, frame), segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), SCAN, ...after, Buffer.from([0xff, 0xd9]),
  ]);
}

/** A chunk of a WebP file. */
export function webpChunk(type: string, data: Buffer | string): Buffer {
  const body = Buffer.from(data as Buffer);
  const chunk = Buffer.alloc(8 + body.length + (body.length % 2));
  chunk.write(type, 0, 'latin1');
  chunk.writeUInt32LE(body.length, 4);
  body.copy(chunk, 8);
  return chunk;
}

export function webp(width = 1_400, height = 700, kind: 'VP8 ' | 'VP8L' | 'VP8X' = 'VP8X', extra: Buffer[] = [], flags = 0): Buffer {
  const head = Buffer.alloc(10);
  if (kind === 'VP8X') {
    head[0] = flags;
    head.writeUIntLE(width - 1, 4, 3);
    head.writeUIntLE(height - 1, 7, 3);
  } else if (kind === 'VP8L') {
    head[0] = 0x2f;
    head.writeUInt32LE((width - 1) | ((height - 1) << 14), 1);
  } else {
    head.set([0x9d, 0x01, 0x2a], 3);
    head.writeUInt16LE(width, 6);
    head.writeUInt16LE(height, 8);
  }
  const body = Buffer.concat([Buffer.from('WEBP'), webpChunk(kind, head), ...(kind === 'VP8X' ? [webpChunk('VP8 ', 'pixels')] : []), ...extra]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from('RIFF'), size, body]);
}

/** A Universal VTT file as Dungeondraft writes it: places and ranges in squares, colours as aarrggbb. */
export const uvtt = (changes: Record<string, unknown> = {}) => ({
  format: 0.3,
  resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 20, y: 10 }, pixels_per_grid: 70 },
  line_of_sight: [[{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2.5 }]],
  objects_line_of_sight: [[{ x: 5, y: 5 }, { x: 6, y: 5 }]],
  portals: [
    { position: { x: 4, y: 1 }, bounds: [{ x: 3.5, y: 1 }, { x: 4.5, y: 1 }], rotation: 0, closed: true, freestanding: false },
    { position: { x: 8, y: 1 }, bounds: [{ x: 7.5, y: 1 }, { x: 8.5, y: 1 }], rotation: 0, closed: false, freestanding: false },
  ],
  environment: { baked_lighting: false, ambient_light: 'ff202020' },
  lights: [{ position: { x: 2, y: 3 }, range: 4, intensity: 8, color: 'ffeaad5f', shadows: true }],
  image: png(1_400, 700).toString('base64'),
  ...changes,
});

const made: string[] = [];
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A temporary folder with these files in it. An object is written as JSON. */
export function folder(files: Record<string, Buffer | string | object> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'dungeon-maps-'));
  made.push(root);
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  }
  return root;
}
