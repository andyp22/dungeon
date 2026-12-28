import { crc32 } from 'node:zlib';

/** The kinds of pictures a map can be, told by their bytes and never by their name. */
export interface Picture {
  kind: 'png' | 'jpg' | 'webp';
  width: number;
  height: number;
}

/** More than any browser draws. */
const MAX_SIDE = 16_384;

const has = (bytes: Buffer, at: number, text: string) => bytes.toString('latin1', at, at + text.length) === text;

function png(bytes: Buffer): Picture | null {
  if (bytes.length < 24 || !has(bytes, 0, '\x89PNG\r\n\x1a\n') || !has(bytes, 12, 'IHDR')) return null;
  return { kind: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const ascii = (text: string) => Buffer.from(text, 'latin1');
const EXIF = 'Exif\0\0';

/** Which way up the EXIF of a picture says it is to be drawn: 1 to 8, and 1 if it does not say. */
function orientationOf(exif: Buffer): number {
  const tiff = has(exif, 0, EXIF) ? exif.subarray(EXIF.length) : exif;
  const little = has(tiff, 0, 'II');
  if (tiff.length < 8 || (!little && !has(tiff, 0, 'MM'))) return 1;
  const short = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const first = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (first + 2 > tiff.length) return 1;
  for (let at = first + 2, left = short(first); left > 0 && at + 12 <= tiff.length; at += 12, left--) {
    if (short(at) !== 0x0112) continue;
    const value = short(at + 8);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** An EXIF that says which way up the picture is and nothing else. */
function onlyOrientation(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  return tiff;
}

interface Segment {
  marker: number;
  /** Marker and length included, and for a start of scan the pixels that follow it. */
  bytes: Buffer;
  data: Buffer;
}

const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

/** The segments of a JPEG up to its end. It returns false if the file breaks off before that. */
function* segments(bytes: Buffer): Generator<Segment, boolean> {
  if (!has(bytes, 0, '\xff\xd8')) return false;
  for (let at = 2; at + 2 <= bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xd9) return true;
    // Fill bytes, and markers that stand alone.
    if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += marker === 0xff ? 1 : 2;
      continue;
    }
    if (at + 4 > bytes.length) return false;
    const length = bytes.readUInt16BE(at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > bytes.length) return false;
    const data = bytes.subarray(at + 4, end);
    if (marker === 0xda) {
      // In the pixels an ff is followed by a zero or a restart marker. Anything else begins a segment.
      while (end + 1 < bytes.length) {
        const next = bytes[end + 1] ?? 0;
        if (bytes[end] === 0xff && next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
        end++;
      }
    }
    yield { marker, data, bytes: bytes.subarray(at, end) };
    at = end;
  }
  return false;
}

function jpeg(bytes: Buffer): Picture | null {
  let orientation = 1;
  for (const { marker, data } of segments(bytes)) {
    if (marker === 0xe1 && has(data, 0, EXIF)) orientation = orientationOf(data);
    if (!isFrame(marker) || data.length < 5) continue;
    const [height, width] = [data.readUInt16BE(1), data.readUInt16BE(3)];
    // A browser turns it as its EXIF says, and from 5 on that is onto its side.
    return orientation < 5 ? { kind: 'jpg', width, height } : { kind: 'jpg', width: height, height: width };
  }
  return null;
}

function webp(bytes: Buffer): Picture | null {
  if (bytes.length < 30 || !has(bytes, 0, 'RIFF') || !has(bytes, 8, 'WEBP')) return null;
  const picture = (width: number, height: number): Picture => ({ kind: 'webp', width, height });
  if (has(bytes, 12, 'VP8X')) return picture(bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1);
  if (has(bytes, 12, 'VP8L') && bytes[20] === 0x2f) {
    const sizes = bytes.readUInt32LE(21);
    return picture((sizes & 0x3fff) + 1, ((sizes >>> 14) & 0x3fff) + 1);
  }
  if (has(bytes, 12, 'VP8 ') && has(bytes, 23, '\x9d\x01\x2a')) return picture(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff);
  return null;
}

/** What the file is, or null if it is no picture of those kinds or one no browser would draw. */
export function pictureOf(bytes: Buffer): Picture | null {
  const found = png(bytes) ?? jpeg(bytes) ?? webp(bytes);
  return found && [found.width, found.height].every((side) => side >= 1 && side <= MAX_SIDE) ? found : null;
}

/** What of a PNG says how it looks. All else, its words and dates among them, stays behind. */
const PNG_KEPT = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'bKGD', 'pHYs', 'cICP', 'acTL', 'fcTL', 'fdAT']);

function cleanPng(bytes: Buffer): Buffer | null {
  const kept = [bytes.subarray(0, 8)];
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + bytes.readUInt32BE(at);
    if (end > bytes.length) return null;
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (PNG_KEPT.has(type)) kept.push(bytes.subarray(at, end));
    else if (type === 'eXIf') {
      const orientation = orientationOf(bytes.subarray(at + 8, end - 4));
      if (orientation !== 1) kept.push(pngChunk('eXIf', onlyOrientation(orientation)));
    }
    if (type === 'IEND') return Buffer.concat(kept);
    at = end;
  }
  return null;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([ascii(type), data]);
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

function jpegSegment(marker: number, data: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}

function cleanJpeg(bytes: Buffer): Buffer | null {
  const kept: Buffer[] = [];
  let orientation = 1;
  let jfif: Buffer | undefined;
  const found = segments(bytes);
  let next = found.next();
  for (; !next.done; next = found.next()) {
    const { marker, data, bytes: whole } = next.value;
    // Without the thumbnail it may hold.
    if (marker === 0xe0 && has(data, 0, 'JFIF\0') && data.length >= 12) jfif = jpegSegment(marker, Buffer.concat([data.subarray(0, 12), Buffer.alloc(2)]));
    else if (marker === 0xe1 && has(data, 0, EXIF)) orientation = orientationOf(data);
    // Of the application segments only those that say how the colours are meant: a profile, and Adobe's transform.
    else if ((marker === 0xe2 && has(data, 0, 'ICC_PROFILE\0')) || (marker === 0xee && has(data, 0, 'Adobe'))) kept.push(whole);
    // And no comment.
    else if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) kept.push(whole);
  }
  if (!next.value) return null;
  const exif = orientation === 1 ? [] : [jpegSegment(0xe1, Buffer.concat([ascii(EXIF), onlyOrientation(orientation)]))];
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...(jfif ? [jfif] : []), ...exif, ...kept, Buffer.from([0xff, 0xd9])]);
}

const WEBP_KEPT = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
/** The flags of VP8X that say there is EXIF and XMP. */
const [HAS_EXIF, HAS_XMP] = [0x08, 0x04];

function webpChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(data.length);
  return Buffer.concat([ascii(type), length, data, Buffer.alloc(data.length % 2)]);
}

function cleanWebp(bytes: Buffer): Buffer | null {
  const end = 8 + bytes.readUInt32LE(4);
  if (end > bytes.length) return null;
  const kept: Buffer[] = [];
  let orientation = 1;
  let at = 12;
  while (at + 8 <= end) {
    const length = bytes.readUInt32LE(at + 4);
    const after = at + 8 + length + (length % 2);
    if (at + 8 + length > end) return null;
    const type = bytes.toString('latin1', at, at + 4);
    if (type === 'EXIF') orientation = orientationOf(bytes.subarray(at + 8, at + 8 + length));
    else if (WEBP_KEPT.has(type)) kept.push(Buffer.from(bytes.subarray(at, after)));
    at = after;
  }
  const head = kept.find((chunk) => has(chunk, 0, 'VP8X'));
  if (head && head.length > 8) {
    head[8] = ((head[8] ?? 0) & ~(HAS_EXIF | HAS_XMP)) | (orientation === 1 ? 0 : HAS_EXIF);
    if (orientation !== 1) kept.push(webpChunk('EXIF', onlyOrientation(orientation)));
  }
  const body = Buffer.concat([ascii('WEBP'), ...kept]);
  return webpChunk('RIFF', body);
}

/**
 * The picture without what a camera, an editor or a painter wrote into it, such as the prompt it was
 * made from. The pixels are not encoded again. Null for what is no whole picture, as what cannot be
 * read through could hide anything.
 */
export function withoutMetadata(bytes: Buffer): Buffer | null {
  const picture = pictureOf(bytes);
  if (!picture) return null;
  return { png: cleanPng, jpg: cleanJpeg, webp: cleanWebp }[picture.kind](bytes);
}
