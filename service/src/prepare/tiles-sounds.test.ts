import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, truncateSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { MODULE_ID } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { folder, jpeg, png, pngChunk, webp } from '../maps/fixtures';
import { type Found, clearFiles, isSafeSvg, keepFiles, remarksOf, tilesAndSoundsIn } from './tiles-sounds';

/** As `toObject` of Foundry 13.351 gives them. */
const tile = (changes: Record<string, unknown> = {}) => ({
  _id: 'tile000000000001', x: 300, y: 400, width: 200, height: 100, elevation: 0, sort: 0, rotation: 0, alpha: 1, hidden: false, locked: false,
  texture: { src: 'pictures/barrel.webp', anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0, fit: 'fill', scaleX: 1, scaleY: 1, rotation: 0, tint: '#FFFFFF', alphaThreshold: 0.75 },
  restrictions: { light: false, weather: false }, occlusion: { mode: 0, alpha: 0 }, video: { loop: true, autoplay: true, volume: 0 }, flags: {},
  ...changes,
});
const showing = (src: unknown, changes: Record<string, unknown> = {}) => tile({ ...changes, texture: { ...tile().texture, src } });
const sound = (changes: Record<string, unknown> = {}) => ({
  _id: 'sound00000000001', x: 500, y: 600, elevation: 0, radius: 30, path: 'sounds/brook.ogg', repeat: false, volume: 0.5, walls: true, easing: true, hidden: false,
  darkness: { min: 0, max: 1 }, effects: { base: { intensity: 5 }, muffled: { type: 'lowpass', intensity: 5 } }, flags: {},
  ...changes,
});
/** The picture begins at 100,200 of the scene. */
const AREA = { left: 100, top: 200, width: 1_000, height: 800 };
const inScene = (tiles: unknown[], sounds: unknown[] = []) => tilesAndSoundsIn({ tiles, sounds }, AREA);

describe('the tiles of a scene', () => {
  it('are taken with all that changes how they look, from the corner of the picture', () => {
    const { tiles, leftOut } = inScene([tile({ elevation: 20, sort: 3, rotation: 45, alpha: 0.5, occlusion: { mode: 1, alpha: 0.2 }, restrictions: { light: true, weather: true } })]);
    expect(tiles).toEqual([{
      src: 'pictures/barrel.webp',
      part: {
        x: 200, y: 200, width: 200, height: 100, elevation: 20, sort: 3, rotation: 45, alpha: 0.5,
        texture: { anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0, fit: 'fill', scaleX: 1, scaleY: 1, tint: '#ffffff', alphaThreshold: 0.75 },
        occlusion: { mode: 1, alpha: 0.2 }, restrictions: { light: true, weather: true },
      },
    }]);
    expect(leftOut).toEqual({ tiles: {}, sounds: {} });
  });

  it('say how they play if they are videos', () => {
    expect(inScene([showing('a/fire.WEBM')]).tiles[0]?.part.video).toEqual({ loop: true, autoplay: true, volume: 0 });
  });

  it('are left out if players do not see them, and it is said how many', () => {
    expect(inScene([tile({ hidden: true }), tile({ hidden: true }), tile()])).toMatchObject({ tiles: [{}], leftOut: { tiles: { hidden: 2 } } });
  });

  it('do not hold the original with what only the DM may see, in no copy of it either, and it is not counted', () => {
    const original = showing('worlds/maps-prepare/original.png', { flags: { [MODULE_ID]: { original: true } } });
    expect(inScene([original, { ...original, flags: {} }, { ...original, hidden: true }])).toEqual({ tiles: [], sounds: [], leftOut: { tiles: {}, sounds: {} } });
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ['over the edge', { x: 0, width: 101 }, true], ['beside the edge', { x: 0, width: 100 }, false], ['below', { y: 1_000 }, false],
    ['turned so that a corner is on it', { x: 0, y: 500, width: 90, height: 90, rotation: 45 }, true],
    ['so large that it reaches it', { x: 0, width: 90, texture: { ...tile().texture, scaleX: -2 } }, true],
  ])('are those on the picture: %s', (_case, changes, taken) => {
    expect(inScene([tile(changes)]).leftOut.tiles).toEqual(taken ? {} : { outside: 1 });
  });

  it('are left out one by one when something in them is odd', () => {
    const odd = [tile({ width: -5 }), tile({ x: 'left' }), tile({ texture: null }), tile({ occlusion: { mode: 2, alpha: 0 } }), null, 'tile', showing('a.webp', { alpha: 7 })];
    expect(inScene([...odd, tile()])).toMatchObject({ tiles: [{}], leftOut: { tiles: { odd: odd.length } } });
  });

  it.each([
    ['https://example.com/a.webp', 'elsewhere'], ['//example.com/a.webp', 'elsewhere'], ['data:image/png;base64,AAAA', 'elsewhere'], ['C:/Users/a.png', 'elsewhere'], ['c%3A/a.png', 'elsewhere'],
    ['../secret/a.png', 'elsewhere'], ['a/%2e%2e/%2E%2e/a.png', 'elsewhere'], ['a\\b.png', 'elsewhere'], ['a%5C..%5Cb.png', 'elsewhere'], ['/etc/a.png', 'elsewhere'], ['a.png%00', 'elsewhere'],
    ['a.tiff', 'kind'], ['a.ogg', 'kind'], ['no-extension', 'kind'], ['a.png/', 'kind'], [null, 'missing'], ['', 'missing'],
  ])('are not taken from %s', (src, why) => {
    expect(inScene([showing(src)])).toEqual({ tiles: [], sounds: [], leftOut: { tiles: { [why]: 1 }, sounds: {} } });
  });

  it('have whole numbers where a map has them, and none that is only large or turned often is odd', () => {
    const texture = { ...tile().texture, offsetX: 2.5, offsetY: -0.2, scaleX: 250, scaleY: -250 };
    const { tiles, leftOut } = inScene([
      tile({ x: 300.4, y: 399.6, width: 200, height: 100.5, sort: 1.5, rotation: -90.5, elevation: 7.25, texture }),
      tile({ width: 0.2, height: 0.2, rotation: 725, elevation: -1e9 }),
    ]);
    expect(leftOut.tiles).toEqual({});
    expect(tiles.map(({ part }) => part)).toMatchObject([
      { x: 200, y: 200, width: 200, height: 101, sort: 2, rotation: 269.5, elevation: 7.25, texture: { offsetX: 3, offsetY: 0, scaleX: 100, scaleY: -100 } },
      { width: 1, height: 1, rotation: 5, elevation: -10_000 },
    ]);
  });

  it('are left out as hidden if nothing of them can be seen', () => {
    expect(inScene([tile({ alpha: 0 }), tile({ width: 0 }), tile({ height: 0 }), tile({ alpha: 0.01 })])).toMatchObject({ tiles: [{}], leftOut: { tiles: { hidden: 3 } } });
  });

  it('are no more than a map can have', () => {
    expect(inScene(Array.from({ length: 503 }, () => tile()))).toMatchObject({ tiles: { length: 500 }, leftOut: { tiles: { 'too many': 3 } } });
  });
});

describe('the sounds of a scene', () => {
  it('are taken with how they are heard', () => {
    expect(inScene([], [sound({ repeat: true, darkness: { min: 0.3, max: null } })]).sounds).toEqual([{
      src: 'sounds/brook.ogg',
      part: { x: 400, y: 400, radius: 30, volume: 0.5, walls: true, easing: true, repeat: true, darkness: { min: 0.3, max: 1 }, effects: { muffled: { type: 'lowpass', intensity: 5 } } },
    }]);
  });

  it('lose an effect that Foundry does not have, and a radius without end', () => {
    expect(inScene([], [sound({ radius: 99_999, effects: { base: { type: 'The ambush', intensity: 5 }, muffled: {} } })]).sounds[0]?.part).toEqual({ x: 400, y: 400, radius: 10_000, volume: 0.5, walls: true, easing: true, repeat: false, darkness: { min: 0, max: 1 } });
  });

  it('may have any radius and place, and are off without a volume', () => {
    const { sounds, leftOut } = inScene([], [sound({ x: 500.5, y: 600.4, radius: 12.345, effects: { base: { type: 'reverb', intensity: 4.6 }, muffled: {} } }), sound({ volume: 0 })]);
    expect(sounds.map(({ part }) => part)).toMatchObject([{ x: 401, y: 400, radius: 12.345, effects: { base: { type: 'reverb', intensity: 5 } } }]);
    expect(leftOut.sounds).toEqual({ off: 1 });
  });

  it('are left out if they are off, are heard nowhere, are beside the picture, or are of another kind', () => {
    expect(inScene([], [sound({ hidden: true }), sound({ radius: 0 }), sound({ x: 99 }), sound({ path: 'a.png' }), sound({ path: 'https://example.com/a.ogg' }), sound({ volume: 'loud' }), sound({ path: null })]))
      .toEqual({ tiles: [], sounds: [], leftOut: { tiles: {}, sounds: { off: 2, outside: 1, kind: 1, elsewhere: 1, odd: 1, missing: 1 } } });
  });
});

const magic = (at: number, text: string) => Buffer.concat([Buffer.alloc(at), Buffer.from(text, 'latin1'), Buffer.alloc(20)]);
const OGG = magic(0, 'OggS');
const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>';
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

describe('the files of tiles and sounds', () => {
  const tiles = (...srcs: string[]): Found => inScene(srcs.map((src) => showing(src)));
  const sounds = (...paths: string[]): Found => inScene([], paths.map((path) => sound({ path })));
  function places(data: Record<string, Buffer | string> = {}, publicFiles: Record<string, Buffer | string> = {}) {
    const under = (at: string, files: Record<string, Buffer | string>) => Object.fromEntries([['.keep', ''], ...Object.entries(files)].map(([name, content]) => [`${at}/${name}`, content] as [string, Buffer | string]));
    const root = folder({ ...under('user/Data', data), ...under('app/resources/app/public', publicFiles), 'kept/.keep': '' });
    return { root, folder: join(root, 'kept', 'files'), dataPath: join(root, 'user'), appPath: join(root, 'app') };
  }
  const kept = (at: string) => (existsSync(at) ? readdirSync(at).sort() : []);

  it('are kept once by what is in them, whether they are of the user or came with Foundry', async () => {
    const at = places({ 'my pictures/100% oak.webp': webp(50, 50), 'copy.webp': webp(50, 50) }, { 'icons/svg/door.svg': SVG });
    const result = await keepFiles(tiles('my%20pictures/100%25%20oak.webp', 'copy.webp?123', 'icons/svg/door.svg'), at);
    const [oak, door] = [`${sha(webp(50, 50))}.webp`, `${sha(SVG)}.svg`];
    expect(result.leftOut).toEqual({ tiles: {}, sounds: {} });
    expect(result.tiles?.map(({ file }) => file)).toEqual([oak, oak, door]);
    expect(result.tiles?.[0]).toMatchObject({ x: 200, y: 200, width: 200 });
    expect(result).not.toHaveProperty('sounds');
    expect(kept(at.folder)).toEqual([oak, door].sort());
    expect(readFileSync(join(at.folder, door), 'utf8')).toBe(SVG);
    expect(JSON.stringify(result.tiles)).not.toMatch(/oak|door|src/);
    // Again, and nothing is left half written.
    expect(await keepFiles(tiles('copy.webp'), at)).toMatchObject({ tiles: [{ file: oak }] });
    expect(kept(at.folder)).toHaveLength(2);
  });

  it('are found as Foundry finds them: first among its own, also where it is run from its source', async () => {
    const at = places({ 'icons/a.png': png(1, 1) }, { 'icons/a.png': png(2, 2) });
    expect((await keepFiles(tiles('icons/a.png'), at)).tiles?.[0]?.file).toBe(`${sha(png(2, 2))}.png`);
    const source = folder({ 'public/icons/a.png': png(3, 3) });
    expect((await keepFiles(tiles('icons/a.png'), { ...at, appPath: source })).tiles?.[0]?.file).toBe(`${sha(png(3, 3))}.png`);
  });

  it('lose what was written into a picture, and go by the kind that it is', async () => {
    const at = places({ 'a.jpeg': jpeg(50, 50), 'b.jpg': png(50, 50, [pngChunk('tEXt', 'note\0TRAITOR')]) });
    const { tiles: taken } = await keepFiles(tiles('a.jpeg', 'b.jpg'), at);
    expect(taken?.map(({ file }) => file.split('.')[1])).toEqual(['jpg', 'png']);
    expect(readFileSync(join(at.folder, taken![1]!.file))).toEqual(png(50, 50));
  });

  it('are left out if they are gone, and so are folders', async () => {
    const at = places();
    mkdirSync(join(at.dataPath, 'Data', 'folder.png'));
    expect(await keepFiles(tiles('gone.png', 'folder.png', 'a/b/gone.png', '100%.png'), at)).toEqual({ leftOut: { tiles: { missing: 4 }, sounds: {} } });
  });

  it('are never taken through a link that leads elsewhere', async () => {
    const at = places();
    const secret = folder({ 'a.png': png(1, 1) });
    symlinkSync(secret, join(at.dataPath, 'Data', 'linked'), 'junction');
    expect((await keepFiles(tiles('linked/a.png'), at)).leftOut.tiles).toEqual({ elsewhere: 1 });
    expect(kept(at.folder)).toEqual([]);
  });

  it('are not taken if they are too large', async () => {
    const MEGABYTE = 1024 * 1024;
    const at = places({ 'a.png': png(), 'a.webm': magic(0, '\x1a\x45\xdf\xa3'), 'a.ogg': OGG });
    for (const [name, most] of [['a.png', 20], ['a.webm', 100], ['a.ogg', 30]] as const) truncateSync(join(at.dataPath, 'Data', name), most * MEGABYTE + 1);
    expect(await keepFiles({ ...tiles('a.png', 'a.webm'), sounds: sounds('a.ogg', 'a.webm').sounds }, at)).toEqual({ leftOut: { tiles: { 'too large': 2 }, sounds: { 'too large': 2 } } });
  });

  it.each<[string, Buffer]>([
    ['gif', magic(0, 'GIF89a')], ['avif', magic(4, 'ftypavif')], ['webm', magic(0, '\x1a\x45\xdf\xa3')], ['mp4', magic(4, 'ftypisom')],
  ])('can be pictures and videos of the kind %s, if they are that', async (kind, bytes) => {
    const at = places({ [`a.${kind}`]: bytes, [`b.${kind}`]: 'TRAITOR, and no picture' });
    expect(await keepFiles(tiles(`a.${kind}`, `b.${kind}`), at)).toMatchObject({ tiles: [{ file: `${sha(bytes)}.${kind}` }], leftOut: { tiles: { content: 1 } } });
  });

  it.each<[string, Buffer]>([
    ['mp3', magic(0, 'ID3')], ['mp3', magic(0, '\xff\xfb')], ['ogg', OGG], ['opus', OGG], ['wav', Buffer.from('RIFF\0\0\0\0WAVE')], ['flac', magic(0, 'fLaC')], ['m4a', magic(4, 'ftypM4A ')], ['webm', magic(0, '\x1a\x45\xdf\xa3')],
  ])('can be sounds of the kind %s, if they are that', async (kind, bytes) => {
    const at = places({ [`a.${kind}`]: bytes, [`b.${kind}`]: '<html>TRAITOR</html>' });
    expect(await keepFiles(sounds(`a.${kind}`, `b.${kind}`), at)).toMatchObject({ sounds: [{ file: `${sha(bytes)}.${kind}`, radius: 30 }], leftOut: { sounds: { content: 1 } } });
  });

  it('say of a drawing that can do more than be looked at that it is not safe', async () => {
    const at = places({ 'a.svg': SVG.replace('<path', '<script>x</script><path') });
    expect((await keepFiles(tiles('a.svg'), at)).leftOut.tiles).toEqual({ unsafe: 1 });
  });

  it('add to what was left out before', async () => {
    const found = inScene([tile({ hidden: true }), showing('gone.png')]);
    expect((await keepFiles(found, places())).leftOut).toEqual({ tiles: { hidden: 1, missing: 1 }, sounds: {} });
  });
});

it('what was left out is said by its reason', () => {
  expect(remarksOf({ tiles: { hidden: 2, missing: 1 }, sounds: { off: 1 } })).toEqual([
    { kind: 'not taken', what: 'tile', why: 'hidden', count: 2 }, { kind: 'not taken', what: 'tile', why: 'missing', count: 1 }, { kind: 'not taken', what: 'sound', why: 'off', count: 1 },
  ]);
  expect(remarksOf({ tiles: {}, sounds: {} })).toEqual([]);
});

describe('files that no map uses any more', () => {
  const name = (letter: string, kind = 'webp') => `${letter.repeat(64)}.${kind}`;
  const DAY = 24 * 60 * 60 * 1_000;

  it('are removed after a day, and nothing else is', async () => {
    const others = ['notes.txt', `${name('c')}.tmp`, `${'d'.repeat(32)}.webp`, name('e', 'html')];
    const at = folder(Object.fromEntries([name('a'), name('a', 'ogg'), name('b'), name('f'), ...others].map((file) => [file, 'x'])));
    mkdirSync(join(at, name('9')));
    const old = new Date(Date.now() - DAY - 60_000);
    for (const file of readdirSync(at)) if (file !== name('f')) utimesSync(join(at, file), old, old);
    await clearFiles(at, new Set([name('b')]));
    expect(readdirSync(at).sort()).toEqual([...others, name('b'), name('f'), name('9')].sort());
  });

  it('are no matter if there is no such folder', async () => {
    await expect(clearFiles(join(folder(), 'none'), new Set())).resolves.toBeUndefined();
  });
});

describe('a drawing in SVG', () => {
  const svg = (inner: string, attributes = '') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${attributes}>${inner}</svg>`;

  it.each([
    SVG, `\ufeff${SVG}`, `<!-- by hand -->\n${svg('')}`, `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">${svg('')}`,
    svg('<linearGradient id="a"/><path fill="url(#a)" style="stroke: url( \'#a\' )"/><use xlink:href="#a"/><image href="data:image/png;base64,AAAA"/>'), svg('<path font-family="x"/>', ' version="1.1"'),
    '<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:g/></svg:svg>', svg('<style><![CDATA[ .a > .b { fill: red } ]]></style><text xml:space="preserve">a &gt; b</text><!-- <b> -->'),
    svg('<g inkscape:label="a"/><sodipodi:namedview pagecolor="#fff"/><metadata><rdf:RDF><cc:Work rdf:about=""><dc:title>x</dc:title></cc:Work></rdf:RDF></metadata>', ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:cc="http://creativecommons.org/ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"'),
  ])('is taken if it is only a drawing: %s', (text) => expect(isSafeSvg(Buffer.from(text))).toBe(true));

  it.each([
    svg('<script>x</script>'), svg('<x:SCRIPT xmlns:x="http://www.w3.org/1999/xhtml"/>'), svg('<foreignObject/>'), svg('<iframe src="a"/>'),
    svg('', ' onload="x"'), svg('<path d="M0"onclick = \'x\'/>'), svg('<set attributeName="onload" to="x"/>'), svg('<animate attributeName="xlink:href" to="javascript:x"/>'),
    svg('<image href="https://example.com/a.png"/>'), svg('<image xlink:href = "a.png"/>'), svg('<a href="&#106;avascript:x"/>'), svg('<use href="data:image/svg+xml,x#a"/>'),
    svg('<style>@import "a.css";</style>'), svg('<path fill="url(https://example.com/a#b)"/>'), svg('<path fill="&#117;rl(//example.com/a)"/>'), svg('<path style="fill:\\75rl(//example.com)"/>'),
    `<?xml-stylesheet href="a.css"?>${svg('')}`, `<!DOCTYPE svg [<!ENTITY a "x">]>${svg('&a;')}`, '<html><svg/></html>', 'words', '', Buffer.from(SVG, 'utf16le').toString('latin1'),
    svg('<img xmlns="http://www.w3.org/1999/xhtml" srcset="//example.com/a.png"/>'), svg('<h:div/>', ' xmlns:h="http://www.w3.org/1999/xhtml"'), svg('<h:div/>', ' xmlns:h="http://www.w3.org/1999/&#120;html"'),
    svg('<g xmlns:svg="http://www.w3.org/1999/xhtml"><svg:form/></g>'), svg('<g><g xmlns="http://www.w3.org/1998/Math/MathML"/></g>'), svg('<x:a xmlns:x="https://example.com/any"/>'), svg('<unknown:g/>'), svg('<g unknown:a="1"/>'),
    svg('<image srcset="a.png"/>'), svg('<a ping="//example.com"/>'), svg('<g action="a"/>'), svg('<g formaction="a"/>'), svg('<g h:style="a"/>', ' xmlns:h="http://www.w3.org/1999/xhtml"'),
    '<svg><g/></svg>', svg('<g>'), svg('</g>'), svg('<g a=b/>'), svg('a < b'), `${svg('')}<g/>`, svg('<!-- '), '<svg xmlns="http://www.w3.org/2000/svg">',
  ])('is refused if it can do more: %s', (text) => expect(isSafeSvg(Buffer.from(text, 'latin1'))).toBe(false));
});
