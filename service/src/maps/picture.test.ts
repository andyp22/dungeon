import { describe, expect, it } from 'vitest';
import { SCAN, exif, jpeg, jpegExif, png, pngChunk, segment, webp, webpChunk } from './fixtures';
import { pictureOf, withoutMetadata } from './picture';

describe('what kind of picture a file is, by its bytes', () => {
  it.each([
    ['png', png(640, 480)],
    ['jpg', jpeg(640, 480)],
    ['webp', webp(640, 480, 'VP8 ')],
    ['webp', webp(640, 480, 'VP8L')],
    ['webp', webp(640, 480, 'VP8X')],
  ])('is read for a %s', (kind, bytes) => {
    expect(pictureOf(bytes)).toEqual({ kind, width: 640, height: 480 });
  });

  it.each([
    ['nothing', Buffer.alloc(0)],
    ['an svg', Buffer.from('<svg onload="x()"/>')],
    ['a gif', Buffer.from('GIF89a..........')],
    ['a cut off png', png().subarray(0, 20)],
    ['a jpeg without a size', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xd9])],
    ['a jpeg whose segment has no length', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ['a picture of no size', png(0, 10)],
    ['a picture too large for a browser', png(20_000, 10)],
  ])('is none for %s', (_case, bytes) => {
    expect(pictureOf(bytes)).toBeNull();
  });
});

it('gives the size a browser draws of a JPEG that is turned on its side', () => {
  expect(pictureOf(jpeg(640, 480, [jpegExif(6)]))).toMatchObject({ width: 480, height: 640 });
  expect(pictureOf(jpeg(640, 480, [jpegExif(3)]))).toMatchObject({ width: 640, height: 480 });
});

describe('the copy that players are sent', () => {
  const SECRET = 'TRAITOR';
  const clean = (bytes: Buffer) => {
    const copy = withoutMetadata(bytes);
    expect(copy?.toString('latin1')).not.toContain(SECRET);
    return copy;
  };

  it('of a PNG has the pixels and colours, and no words, date or anything unknown', () => {
    const colours = [pngChunk('gAMA', 'abcd'), pngChunk('PLTE', 'rgb'), pngChunk('tRNS', 'a')];
    const words = ['tEXt', 'zTXt', 'iTXt', 'tIME', 'prVt', 'eXIf'].map((type) => pngChunk(type, `prompt\0${SECRET}`));
    const dirty = Buffer.concat([png(4, 4, [...colours, ...words]), Buffer.from(SECRET)]);
    expect(clean(dirty)).toEqual(png(4, 4, colours));
  });

  it('of a JPEG has the pixels and colours, and no EXIF, XMP, comments or what is appended', () => {
    const colours = [segment(0xe2, 'ICC_PROFILE\0\x01\x01profile'), segment(0xee, 'Adobe\0d\0\0\0\0\x01'), segment(0xdb, 'table')];
    const words = [
      jpegExif(1, SECRET), segment(0xe1, `http://ns.adobe.com/xap/1.0/\0${SECRET}`), segment(0xfe, SECRET), segment(0xed, `Photoshop 3.0\0${SECRET}`),
      segment(0xe2, `MPF\0${SECRET}`), segment(0xe0, `JFXX\0${SECRET}`),
    ];
    const dirty = Buffer.concat([jpeg(4, 4, [...colours, ...words], [segment(0xfe, SECRET)]), Buffer.from(SECRET)]);
    expect(clean(dirty)).toEqual(jpeg(4, 4, colours));
    expect(clean(dirty)?.includes(SCAN)).toBe(true);
  });

  it('keeps which way up a JPEG is, and nothing else of its EXIF', () => {
    const copy = clean(jpeg(640, 480, [jpegExif(6, SECRET)]));
    expect(pictureOf(copy as Buffer)).toEqual({ kind: 'jpg', width: 480, height: 640 });
    expect(clean(copy as Buffer)).toEqual(copy);
  });

  it('of a WebP has no EXIF or XMP, and says so in its head', () => {
    const dirty = webp(4, 4, 'VP8X', [webpChunk('EXIF', exif(1, SECRET)), webpChunk('XMP ', SECRET), webpChunk('prVt', SECRET)], 0x1c);
    expect(clean(Buffer.concat([dirty, Buffer.from(SECRET)]))).toEqual(webp(4, 4, 'VP8X', [], 0x10));
  });

  it('keeps which way up a WebP is', () => {
    expect(clean(webp(4, 4, 'VP8X', [webpChunk('EXIF', exif(6, SECRET))], 0x08))).toEqual(webp(4, 4, 'VP8X', [webpChunk('EXIF', exif(6))], 0x08));
  });

  it.each([png(4, 4), jpeg(4, 4), webp(4, 4, 'VP8 '), webp(4, 4, 'VP8L')])('of a picture with nothing to take out is the picture', (bytes) => {
    expect(withoutMetadata(bytes)).toEqual(bytes);
  });

  it.each([
    ['a PNG that breaks off', png(4, 4).subarray(0, 40)],
    ['a JPEG that breaks off', jpeg(4, 4).subarray(0, 30)],
    ['a WebP that breaks off', webp(4, 4).subarray(0, 34)],
    ['no picture', Buffer.from('text')],
  ])('is not made of %s, which could hide anything', (_case, bytes) => {
    expect(withoutMetadata(bytes)).toBeNull();
  });
});
