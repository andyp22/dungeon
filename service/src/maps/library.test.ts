import { existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { draw, dungeonSchema, layOut, summarise, toScene } from '@dungeon/mapgen';
import { mapSceneSchema } from '@dungeon/shared';
import { describe, expect, it, vi } from 'vitest';
import { type BookMap, bookId } from '../db/store';
import { type Prepared, knownOf } from '../prepare/prepared';
import { folder, jpeg, jpegExif, png, pngChunk, uvtt } from './fixtures';
import { MapProblem, createMaps, describeCheck } from './library';

// So that a test can have the disk fail once.
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

const SIDECAR = { description: 'A ruined toll house by a ford', tags: ['river', 'ruin'], columns: 20, rows: 10 };
/** The service gives each picture a random name and keeps it. */
function names() {
  const given = new Map<string, string>();
  return (hash: string, kind: string) => {
    const name = given.get(hash) ?? `${String(given.size + 1).padStart(32, '0')}.${kind}`;
    given.set(hash, name);
    return Promise.resolve(name);
  };
}
const foundry = () => folder({ 'Data/keep': '' });
const copies = (data: string) => readdirSync(join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps')).sort();

describe('the map library', () => {
  it('takes exports and pictures with a sidecar, in folders too', async () => {
    const maps = createMaps({ folder: folder({ 'cellar.dd2vtt': uvtt(), 'wild/ford.jpg': jpeg(), 'wild/ford.json': SIDECAR, 'tower.uvtt': uvtt(), '.hidden': 'x' }) });
    expect(await maps.check()).toEqual({ usable: 3, problems: [] });
    expect(await maps.search('', 1)).toEqual({
      total: 3, pages: 1,
      maps: [
        { map: 'cellar.dd2vtt', squares: '20 x 10', walls: true },
        { map: 'tower.uvtt', squares: '20 x 10', walls: true },
        { map: 'wild/ford.jpg', description: SIDECAR.description, tags: SIDECAR.tags, squares: '20 x 10', walls: false },
      ],
    });
  });

  it('finds maps by words of their name, tags and description, the best first', async () => {
    const maps = createMaps({
      folder: folder({
        'ford.png': png(), 'ford.json': SIDECAR,
        'bridge.png': png(), 'bridge.json': { ...SIDECAR, description: 'A stone bridge', tags: ['River'] },
        'cellar.dd2vtt': uvtt(), 'cellar.json': { description: 'Wine racks', tags: [] },
      }),
    });
    const found = async (query: string) => (await maps.search(query, 1)).maps.map(({ map }) => map);
    expect(await found('river RUIN')).toEqual(['ford.png', 'bridge.png']);
    expect(await found('cellar')).toEqual(['cellar.dd2vtt']);
    expect(await found('wine')).toEqual(['cellar.dd2vtt']);
    expect(await found('dragon')).toEqual([]);
  });

  it('gives a page at a time', async () => {
    const files = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`m${String(i).padStart(2, '0')}.dd2vtt`, uvtt()]));
    const maps = createMaps({ folder: folder(files) });
    expect(await maps.search('', 1)).toMatchObject({ total: 26, pages: 2 });
    expect((await maps.search('', 2)).maps).toMatchObject([{ map: 'm25.dd2vtt' }]);
  });

  it('is empty without a folder', async () => {
    const maps = createMaps({ folder: join(folder(), 'maps') });
    expect(await maps.search('', 1)).toEqual({ maps: [], total: 0, pages: 1 });
    expect(await maps.has('cellar.dd2vtt')).toBe(false);
  });

  it('that cannot be read gives no maps to the DM, and says so to the user', async () => {
    const log = vi.fn();
    const maps = createMaps({ folder: join(folder({ maps: 'a file, not a folder' }), 'maps'), log });
    expect(await maps.search('', 1)).toEqual({ maps: [], total: 0, pages: 1 });
    expect(await maps.has('a.png')).toBe(false);
    await expect(maps.scene('a.png', names())).rejects.toThrow(MapProblem);
    expect(log).toHaveBeenCalled();
    await expect(maps.check()).rejects.toThrow();
  });

  it('sees a map that was changed or added since it last looked', async () => {
    const root = folder({ 'a.png': png(), 'a.json': SIDECAR });
    const maps = createMaps({ folder: root });
    await maps.search('', 1);
    writeFileSync(join(root, 'a.json'), JSON.stringify({ ...SIDECAR, description: 'A burnt mill, much changed' }));
    writeFileSync(join(root, 'b.dd2vtt'), JSON.stringify(uvtt()));
    expect((await maps.search('', 1)).maps).toMatchObject([{ map: 'a.png', description: 'A burnt mill, much changed' }, { map: 'b.dd2vtt' }]);
  });
});

describe('a map that the disk would not give up', () => {
  it.each(['EBUSY', 'EACCES'])('is read again the next time (%s)', async (code) => {
    const maps = createMaps({ folder: folder({ 'a.dd2vtt': uvtt() }) });
    vi.mocked(readFile).mockRejectedValueOnce(Object.assign(new Error('busy'), { code }));
    expect(await maps.check()).toEqual({ usable: 0, problems: [{ file: 'a.dd2vtt', problem: `could not be read (${code})` }] });
    expect(await maps.check()).toEqual({ usable: 1, problems: [] });
  });

  it('is not read again while its file is unchanged and it is what is in it that is wrong', async () => {
    const maps = createMaps({ folder: folder({ 'a.dd2vtt': 'not json' }) });
    await maps.check();
    vi.mocked(readFile).mockClear();
    expect((await maps.check()).usable).toBe(0);
    expect(readFile).not.toHaveBeenCalled();
  });
});

describe('a map that cannot be used', () => {
  const SECRET = 'TRAITOR';
  const bad = async (files: Record<string, Buffer | string | object>, file: string) => {
    const maps = createMaps({ folder: folder(files) });
    const { usable, problems } = await maps.check();
    expect(usable).toBe(0);
    expect((await maps.search('', 1)).total).toBe(0);
    const found = problems.find((problem) => problem.file === file);
    expect(found).toBeDefined();
    // Story text is not repeated, whatever is wrong.
    expect(describeCheck({ usable, problems })).not.toContain(SECRET);
    return found?.problem;
  };

  it.each([
    ['is not JSON', `{"image": "${SECRET}`, /not valid JSON/],
    ['has no size', uvtt({ resolution: { [SECRET]: 1 } }), /resolution/],
    ['has a grid of thousands', uvtt({ resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 5_000, y: 10 }, pixels_per_grid: 70 } }), /resolution/],
    ['has a picture that is no picture', uvtt({ image: Buffer.from(SECRET).toString('base64') }), /picture/],
    ['has a picture that is no base64', uvtt({ image: `${SECRET}!!` }), /picture/],
    ['has walls that are no places', uvtt({ line_of_sight: [[{ x: SECRET }]] }), /line_of_sight/],
    ['has more walls than can be', uvtt({ line_of_sight: [Array.from({ length: 30_000 }, (_, i) => ({ x: i % 20, y: 1 }))] }), /walls/],
  ])('%s', async (_case, content, problem) => {
    expect(await bad({ 'a.dd2vtt': content }, 'a.dd2vtt')).toMatch(problem);
  });

  it.each([
    ['has no sidecar', {}, /a\.json/],
    ['has a sidecar that is not JSON', { 'a.json': `${SECRET}{` }, /not valid JSON/],
    ['has no size in its sidecar', { 'a.json': { description: SECRET, tags: [] } }, /columns/],
    ['has something unknown in its sidecar', { 'a.json': { ...SIDECAR, [SECRET]: 1 } }, /sidecar/],
    ['has a size that does not fit it', { 'a.json': { ...SIDECAR, columns: 40 } }, /shape/],
    ['has a huge sidecar', { 'a.json': { ...SIDECAR, description: SECRET.repeat(20_000) } }, /large/],
  ])('%s', async (_case, sidecar, problem) => {
    expect(await bad({ 'a.png': png(), ...sidecar }, 'a.png')).toMatch(problem);
  });

  it('is of a kind that is not used', async () => {
    expect(await bad({ 'a.dungeondraft_map': SECRET }, 'a.dungeondraft_map')).toMatch(/kind/);
  });

  it('has a damaged picture', async () => {
    expect(await bad({ 'a.dd2vtt': uvtt({ image: png().subarray(0, 40).toString('base64') }) }, 'a.dd2vtt')).toMatch(/damaged/);
  });

  it('is a sidecar with no map beside it', async () => {
    expect(await bad({ 'a.json': SIDECAR }, 'a.json')).toMatch(/no map/);
  });

  it('is reported by its file name alone', async () => {
    const root = folder({ 'a.png': png(), 'b.dd2vtt': uvtt(), 'b.json': { description: 'x', tags: [] } });
    expect(describeCheck(await createMaps({ folder: root }).check())).toBe('1 map can be used.\n1 problem:\n  a.png: needs a.json beside it, with its description, tags and size in squares');
    expect(describeCheck({ usable: 2, problems: [] })).toBe('2 maps can be used.');
  });

  it('cannot be reached by a path out of the folder, or a link', async () => {
    const outside = folder({ 'secret.dd2vtt': uvtt() });
    const root = folder({ 'a.dd2vtt': uvtt() });
    let linked = false;
    try {
      symlinkSync(outside, join(root, 'link'), 'junction');
      linked = true;
    } catch {
      // Not every account may make links.
    }
    const maps = createMaps({ folder: root, foundryData: foundry() });
    if (linked) expect((await maps.search('', 1)).total).toBe(1);
    for (const id of ['../a.dd2vtt', join(outside, 'secret.dd2vtt'), 'link/secret.dd2vtt', 'constructor']) {
      expect(await maps.has(id)).toBe(false);
      await expect(maps.scene(id, names())).rejects.toThrow(MapProblem);
    }
  });
});

describe('the scene of a map', () => {
  it('has the walls, doors and lights of the export in pixels, and its picture in Foundry under a random name', async () => {
    const data = foundry();
    const maps = createMaps({ folder: folder({ 'cellar.dd2vtt': uvtt() }), foundryData: data });
    const scene = await maps.scene('cellar.dd2vtt', names());
    expect(mapSceneSchema.parse(scene)).toEqual(scene);
    expect(scene).toEqual({
      file: '00000000000000000000000000000001.png',
      width: 1_400, height: 700, gridSize: 70, lit: false,
      walls: [
        { c: [70, 70, 210, 70], kind: 'wall' },
        { c: [210, 70, 210, 175], kind: 'wall' },
        { c: [350, 350, 420, 350], kind: 'object' },
        { c: [245, 70, 315, 70], kind: 'door' },
        { c: [525, 70, 595, 70], kind: 'window' },
      ],
      lights: [{ x: 140, y: 210, range: 4, color: '#eaad5f', alpha: 0.4 }],
    });
    expect(copies(data)).toEqual([scene.file]);
    expect(readFileSync(join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps', scene.file))).toEqual(png(1_400, 700));
  });

  it('counts from the corner of the export, leaves out what is off the map, and fits a fine grid', async () => {
    const maps = createMaps({
      folder: folder({
        'a.dd2vtt': uvtt({
          resolution: { map_origin: { x: 2, y: 1 }, map_size: { x: 4, y: 2 }, pixels_per_grid: 20 },
          line_of_sight: [[{ x: 2, y: 1 }, { x: 3, y: 1 }], [{ x: 30, y: 30 }, { x: 31, y: 30 }], [{ x: 3, y: 2 }, { x: 3, y: 2 }]],
          objects_line_of_sight: undefined, portals: [], lights: [{ position: { x: 40, y: 1 }, range: 2, intensity: 1, color: 'ffffffff' }],
          image: png(80, 40).toString('base64'),
        }),
      }),
      foundryData: foundry(),
    });
    expect(await maps.scene('a.dd2vtt', names())).toMatchObject({ gridSize: 50, width: 200, height: 100, walls: [{ c: [0, 0, 50, 0] }], lights: [] });
  });

  it.each([
    ['right through it', { x: -5, y: 5 }, { x: 25, y: 5 }, [0, 350, 1_400, 350]],
    ['across a corner', { x: -1, y: 2 }, { x: 2, y: -1 }, [0, 70, 70, 0]],
    ['out of it', { x: 19, y: 5 }, { x: 40, y: 5 }, [1_330, 350, 1_400, 350]],
    ['from very far off', { x: -1e9, y: 5 }, { x: 1e9, y: 5 }, [0, 350, 1_400, 350]],
  ])('keeps the part on the map of a wall or door that goes %s', async (_case, from, to, c) => {
    const content = uvtt({ line_of_sight: [[from, to]], objects_line_of_sight: [], portals: [{ bounds: [from, to], closed: true }] });
    const maps = createMaps({ folder: folder({ 'a.dd2vtt': content }), foundryData: foundry() });
    expect((await maps.scene('a.dd2vtt', names())).walls).toEqual([{ c, kind: 'wall' }, { c, kind: 'door' }]);
  });

  it.each([
    ['beside it', { x: -5, y: -5 }, { x: 25, y: -5 }],
    ['past its corner', { x: -3, y: 2 }, { x: 2, y: -3 }],
    ['that only touches its corner', { x: -1, y: 1 }, { x: 1, y: -1 }],
  ])('leaves out a wall %s', async (_case, from, to) => {
    const maps = createMaps({ folder: folder({ 'a.dd2vtt': uvtt({ line_of_sight: [[from, to]], objects_line_of_sight: [], portals: [] }) }), foundryData: foundry() });
    expect((await maps.scene('a.dd2vtt', names())).walls).toEqual([]);
  });

  it.each([
    ['an export', 'a.dd2vtt', { 'a.dd2vtt': uvtt({ image: png(1_400, 700, [pngChunk('tEXt', 'prompt\0TRAITOR')]).toString('base64') }) }, png(1_400, 700)],
    ['a picture', 'a.jpg', { 'a.jpg': jpeg(2_000, 1_000, [jpegExif(1, 'TRAITOR')]), 'a.json': SIDECAR }, jpeg(2_000, 1_000)],
  ])('copies the picture of %s without what was written into it', async (_case, id, files, expected) => {
    const data = foundry();
    const { file } = await createMaps({ folder: folder(files), foundryData: data }).scene(id, names());
    expect(readFileSync(join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps', file))).toEqual(expected);
  });

  it.each([
    ['has no lights', { lights: [] }, true],
    ['is bright all over', { environment: { ambient_light: 'ffffffff' } }, true],
    ['is dark but for its lights', {}, false],
  ])('%s', async (_case, changes, lit) => {
    const maps = createMaps({ folder: folder({ 'a.dd2vtt': uvtt(changes) }), foundryData: foundry() });
    expect(await maps.scene('a.dd2vtt', names())).toMatchObject({ lit });
  });

  it('of a plain picture has no walls and is lit', async () => {
    const data = foundry();
    const maps = createMaps({ folder: folder({ 'ford.jpg': jpeg(2_000, 1_000), 'ford.json': SIDECAR }), foundryData: data });
    expect(await maps.scene('ford.jpg', names())).toMatchObject({ width: 2_000, height: 1_000, gridSize: 100, walls: [], lights: [], lit: true, file: expect.stringMatching(/\.jpg$/) as string });
  });

  it('is copied once, and again if the copy is gone', async () => {
    const data = foundry();
    const maps = createMaps({ folder: folder({ 'a.dd2vtt': uvtt(), 'b.dd2vtt': uvtt() }), foundryData: data });
    const name = names();
    const first = await maps.scene('a.dd2vtt', name);
    // The same picture is the same file, whatever it is called.
    expect(await maps.scene('b.dd2vtt', name)).toMatchObject({ file: first.file });
    expect(await maps.scene('a.dd2vtt', name)).toEqual(first);
    expect(copies(data)).toEqual([first.file]);
  });

  it.each([
    ['is not set', () => undefined, /FOUNDRY_DATA_PATH is not set/],
    ['is no Foundry data folder', () => folder(), /FOUNDRY_DATA_PATH/],
    ['cannot be written', () => folder({ 'Data/assets': 'a file where the folder should be' }), /could not be copied/],
  ])('says so when the folder of Foundry %s, and writes nothing there', async (_case, where, why) => {
    const data = where();
    const log = vi.fn();
    const maps = createMaps({ folder: folder({ 'crypt-of-TRAITOR.dd2vtt': uvtt() }), foundryData: data, log });
    await expect(maps.scene('crypt-of-TRAITOR.dd2vtt', names())).rejects.toThrow(why);
    await expect(maps.scene('crypt-of-TRAITOR.dd2vtt', names())).rejects.toThrow(MapProblem);
    if (data) expect(existsSync(join(data, 'Data', 'assets', 'claude-dungeon-master'))).toBe(false);
    expect(log).toHaveBeenCalled();
    expect(log.mock.calls.join()).not.toContain('TRAITOR');
  });
});

describe('painted maps', () => {
  const FORD = { name: 'a'.repeat(32), picture: 'A ford at dusk, seen from above', painted: { file: `${'a'.repeat(32)}.png`, columns: 30, rows: 20 } };
  const UNPAINTED = { name: 'b'.repeat(32), picture: 'A tor under snow', painted: null };
  const ID = `painted:${'a'.repeat(32)}`;
  const library = (options: { files?: Record<string, Buffer>; data?: string; own?: Record<string, object | Buffer> } = {}) => createMaps({
    folder: folder(options.own),
    paintedFolder: folder(options.files ?? { [FORD.painted.file]: png(1_536, 1_024, [pngChunk('tEXt', 'prompt\0A ford at dusk')]) }),
    foundryData: options.data,
  }).forGame({ painted: () => Promise.resolve([FORD, UNPAINTED]) });

  it('are found among the others, by what they show, and have no walls', async () => {
    const maps = library({ own: { 'cellar.dd2vtt': uvtt() } });
    expect(await maps.search('', 1)).toMatchObject({ total: 2, maps: [{ map: 'cellar.dd2vtt' }, { map: ID, description: FORD.picture, squares: '30 x 20', walls: false }] });
    expect((await maps.search('dusk', 1)).maps.map(({ map }) => map)).toEqual([ID]);
    expect(await maps.has(ID)).toBe(true);
  });

  it('are shown like the others, without what the painter wrote into them', async () => {
    const data = foundry();
    const scene = await library({ data }).scene(ID, names());
    expect(mapSceneSchema.parse(scene)).toMatchObject({ width: 1_530, height: 1_020, gridSize: 51, walls: [], lights: [], lit: true });
    const [copy = ''] = copies(data);
    expect(readFileSync(join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps', copy)).toString('latin1')).not.toContain('dusk');
  });

  it('are not there before they are painted, or without their file', async () => {
    expect(await library().has(`painted:${UNPAINTED.name}`)).toBe(false);
    const maps = library({ files: {} });
    expect(await maps.has(ID)).toBe(false);
    expect((await maps.search('', 1)).maps).toEqual([]);
    await expect(maps.scene(ID, names())).rejects.toThrow(MapProblem);
  });

  it('are those of the game alone: the library without them has none', async () => {
    const maps = createMaps({ folder: folder(), paintedFolder: folder({ [FORD.painted.file]: png() }) });
    expect(await maps.has(ID)).toBe(false);
  });

  it('are never opened by a name that leads elsewhere', async () => {
    // The picture is there, so only the check of its name keeps it from being opened.
    const root = folder({ 'escape.png': png(1_536, 1_024), 'painted/other': 'x' });
    const maps = createMaps({ folder: folder(), paintedFolder: join(root, 'painted') })
      .forGame({ painted: () => Promise.resolve([{ ...FORD, painted: { ...FORD.painted, file: '../escape.png' } }]) });
    expect(await maps.has(ID)).toBe(false);
    expect((await maps.search('', 1)).maps).toEqual([]);
  });
});

describe('the maps of the book that a game runs', () => {
  const FILE = `${'b'.repeat(64)}.png`;
  const MILL: BookMap = { hash: 'a'.repeat(64), place: 'The old mill', description: 'A mill by a river', gridDrawn: false, shown: { use: 'play', file: FILE, columns: 30, rows: 14.6, feet: 5, crop: [0, 0] }, prepared: null };
  const mill = (shown: Partial<NonNullable<BookMap['shown']>>): BookMap => ({ ...MILL, shown: { ...MILL.shown!, ...shown } });
  const ID = `book:${'a'.repeat(16)}`;
  const picture = png(1_440, 700, [pngChunk('tEXt', 'note\0the old mill')]);
  const library = ({ maps = [MILL], files = { [FILE]: picture }, data, own, log, kept }: { maps?: BookMap[]; files?: Record<string, Buffer>; kept?: string; data?: string; own?: Record<string, object | Buffer>; log?: (line: string) => void } = {}) =>
    createMaps({ folder: folder(own), bookFolder: folder(files), keptFolder: kept, foundryData: data, ...(log && { log }) }).forGame({ book: () => Promise.resolve(maps) });

  it('are not offered as an earlier version left them, which could guess the scale', async () => {
    const maps = library({ maps: [mill({ use: undefined })] });
    expect((await maps.search('', 1)).maps).toEqual([]);
    expect(await maps.has(ID)).toBe(false);
  });

  it('are found by the place they show, before the other maps', async () => {
    const maps = library({ own: { 'ford.png': png(), 'ford.json': SIDECAR } });
    expect(await maps.search('', 1)).toEqual({
      total: 2, pages: 1,
      maps: [
        { map: ID, description: 'The old mill. A mill by a river', tags: ['book'], walls: false, lookOnly: expect.stringMatching(/only to look at/) as string },
        { map: 'ford.png', description: SIDECAR.description, tags: SIDECAR.tags, squares: '20 x 10', walls: false },
      ],
    });
    expect(await maps.search('mill book', 1)).toMatchObject({ total: 1 });
    expect(await maps.has(ID)).toBe(true);
  });

  it('are shown under a random name, without what was written into them', async () => {
    const data = foundry();
    const scene = await library({ data }).scene(ID, names());
    // Foundry takes no square under 50 pixels, so the picture is shown a little larger.
    expect(mapSceneSchema.parse(scene)).toEqual({ file: '00000000000000000000000000000001.png', width: 1_500, height: 730, gridSize: 50, picture: true, walls: [], lights: [], lit: true });
    expect(copies(data)).toEqual([scene.file]);
    expect(readFileSync(join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps', scene.file))).toEqual(png(1_440, 700));
  });

  it('are all offered, those without a drawn grid first, and say when one is drawn', async () => {
    const drawn = { ...MILL, hash: 'c'.repeat(64), gridDrawn: true };
    const { maps: found } = await library({ maps: [drawn, MILL] }).search('mill', 1);
    expect(found.map(({ map, gridDrawn }) => [map, gridDrawn])).toEqual([[ID, undefined], [`book:${'c'.repeat(16)}`, true]]);
  });

  it.each<[string, Partial<NonNullable<BookMap['shown']>>, boolean, string | undefined]>([
    ['nobody knows the scale', { feet: null, use: 'picture' }, false, undefined],
    ['its squares are too large for play', { feet: 100, use: 'picture' }, true, 'the squares drawn on it are 100 feet'],
    ['it has squares for play, but nobody prepared it', { use: 'play' }, true, 'the squares drawn on it are 5 feet'],
    ['each of its squares would be several', { use: 'play', drawn: 10 }, true, 'the squares drawn on it are 10 feet'],
    ['it is for play and none are drawn on it', { use: 'play' }, false, undefined],
  ])('are only to look at when %s, and say so', async (_case, shown, gridDrawn, scale) => {
    const region = library({ maps: [{ ...mill(shown), gridDrawn }], data: foundry() });
    const { maps: [hit] } = await region.search('', 1);
    expect(hit).toMatchObject({ map: ID, lookOnly: expect.stringMatching(/only to look at/) as string });
    expect(hit?.scale).toBe(scale);
    expect(hit).not.toHaveProperty('squares');
    expect(await region.about(ID)).toEqual({ lookOnly: hit?.lookOnly, ...(scale && { scale }) });
    const scene = mapSceneSchema.parse(await region.scene(ID, names()));
    expect(scene).toMatchObject({ picture: true, walls: [] });
    expect(scene).not.toHaveProperty('feet');
  });

  it('are not offered without their picture', async () => {
    const maps = library({ files: {} });
    expect(await maps.search('', 1)).toMatchObject({ total: 0 });
    expect(await maps.has(ID)).toBe(false);
    await expect(maps.scene(ID, names())).rejects.toThrow(MapProblem);
  });

  it('say how a picture that cannot be used is made anew, and not that maps:check knows of it', async () => {
    const log = vi.fn();
    await expect(library({ files: { [FILE]: Buffer.from('TRAITOR') }, data: foundry(), log }).scene(ID, names())).rejects.toThrow(MapProblem);
    expect(log.mock.calls.join()).toMatch(/adventure:maps/);
    expect(log.mock.calls.join()).not.toMatch(/maps:check|TRAITOR|mill/);
  });

  it('are never opened by a name that leads elsewhere', async () => {
    const root = folder({ 'escape.png': png(), 'book/other': 'x' });
    const maps = createMaps({ folder: folder(), bookFolder: join(root, 'book') }).forGame({ book: () => Promise.resolve([mill({ file: '../escape.png' })]) });
    expect(await maps.search('', 1)).toMatchObject({ total: 0 });
  });

  describe('that the user prepared', () => {
    const DRAWN_ON = `${'d'.repeat(64)}.png`;
    const PREPARED: Prepared = {
      file: DRAWN_ON, also: ['c'.repeat(64)],
      scene: {
        width: 1_500, height: 700, gridSize: 50, feet: 5, darkness: 0.5, lit: false,
        walls: [{ c: [50, 50, 450, 50], move: 20, sight: 10, light: 10, sound: 0 }, { c: [450, 50, 450, 250], move: 20, sight: 20, light: 20, sound: 20, door: 'locked' }],
        lights: [{ x: 75, y: 75, config: { dim: 20, bright: 10 } }],
      },
      known: {
        secretDoors: [{ open: [[100, 50, 150, 50]], add: [], door: [100, 50, 150, 50], at: { col: 2, row: 1 }, locked: true }],
        map: { columns: 30, rows: 14, rooms: [{ label: 'TRAITOR 7', middle: { col: 2, row: 2 }, squares: [31, 8] }], ways: [], start: { col: 4, row: 3 } },
        book: { file: 'e'.repeat(64), from: 3, to: 4 },
      },
    };
    const files = { [FILE]: picture, [DRAWN_ON]: png(1_450, 700) };
    const prepared = (more: Partial<BookMap> = {}): BookMap => ({ ...MILL, prepared: PREPARED, ...more });
    const ALSO: BookMap = { ...MILL, hash: 'c'.repeat(64) };

    it('are the ones for play, before the others', async () => {
      const other = { ...MILL, hash: 'f'.repeat(64) };
      const maps = library({ maps: [other, prepared({ gridDrawn: true })], files });
      expect((await maps.search('', 1)).maps).toEqual([
        { map: ID, description: 'The old mill. A mill by a river', tags: ['book'], squares: '30 x 14', walls: true, scale: '5 feet a square', gridDrawn: true },
        expect.objectContaining({ map: `book:${'f'.repeat(16)}`, walls: false, lookOnly: expect.any(String) as string }),
      ]);
      expect(await maps.about(ID)).toEqual({ scale: '5 feet a square' });
      expect(await maps.has(ID)).toBe(true);
    });

    it('say how the squares that are drawn lie in theirs, if that is known of this very picture', async () => {
      const scale = async (file: string) => (await library({ maps: [prepared({ gridDrawn: true, shown: { ...mill({ drawn: 10 }).shown!, file } })], files }).about(ID)).scale;
      expect(await scale(DRAWN_ON)).toBe('5 feet a square. Those drawn on it are 10 feet, so each is 2 x 2 of them');
      expect(await scale(FILE)).toBe('5 feet a square');
    });

    it('are shown as they were drawn, on the picture that was drawn on, with nothing in it that only the DM may know', async () => {
      const data = foundry();
      const nameFor = vi.fn(names());
      const scene = await library({ maps: [prepared()], files, data }).scene(ID, nameFor);
      expect(mapSceneSchema.parse(scene)).toEqual({ file: '00000000000000000000000000000001.png', ...PREPARED.scene, start: { col: 4, row: 3 } });
      expect(readFileSync(join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps', scene.file))).toEqual(png(1_450, 700));
      expect(JSON.stringify(scene)).not.toMatch(/TRAITOR|label|secret|eeee|100,50/i);
      expect(nameFor).toHaveBeenCalledWith(expect.any(String), 'png', { map: MILL.hash, known: knownOf(PREPARED) });
    });

    it('are a new scene if what was drawn changed, and the same one if only what the DM knows did', async () => {
      const nameFor = names();
      const file = async (more: Partial<Prepared>) => (await library({ maps: [prepared({ prepared: { ...PREPARED, ...more } })], files, data: foundry() }).scene(ID, nameFor)).file;
      const first = await file({});
      expect(await file({ known: { ...PREPARED.known, map: { ...PREPARED.known.map, rooms: [] }, book: { file: 'x', from: 1, to: 1 } } })).toBe(first);
      expect(await file({ scene: { ...PREPARED.scene, walls: [] } })).not.toBe(first);
    });

    it('keep the scene that they had before maps could have tiles and sounds', async () => {
      const nameFor = vi.fn(names());
      await library({ maps: [prepared()], files, data: foundry() }).scene(ID, nameFor);
      expect(nameFor.mock.calls.map(([hash]) => hash)).toEqual(['11477e16b6225afbf3acce334df6eaabd983a8efa00daaa39e9ee62b7419c10a']);
    });

    describe('with tiles and sounds', () => {
      const [ROOF, FIRE, BROOK] = [`${'1'.repeat(64)}.svg`, `${'2'.repeat(64)}.webm`, `${'3'.repeat(64)}.webm`];
      const place = { x: 10, y: 20, width: 100, height: 50 };
      const sound = { x: 10, y: 20, radius: 30, volume: 0.5 };
      const WITH: Prepared = { ...PREPARED, scene: { ...PREPARED.scene, tiles: [{ file: ROOF, ...place, elevation: 20 }, { file: FIRE, ...place }, { file: ROOF, ...place }], sounds: [{ file: BROOK, ...sound }] } };
      const keptFiles = { [ROOF]: 'roof', [FIRE]: 'fire', [BROOK]: 'brook' };
      const show = async ({ map = WITH, kept = folder(keptFiles), data = foundry(), nameFor = names(), log }: { map?: Prepared; kept?: string | undefined; data?: string; nameFor?: ReturnType<typeof names>; log?: (line: string) => void } = {}) =>
        mapSceneSchema.parse(await library({ maps: [prepared({ prepared: map })], files, data, kept, ...(log && { log }) }).scene(ID, nameFor));

      it('have their files in Foundry under random names, each the same every time', async () => {
        const [data, nameFor] = [foundry(), names()];
        const scene = await show({ data, nameFor });
        expect(scene.tiles).toEqual([{ file: expect.stringMatching(/^0{31}\d\.svg$/) as string, ...place, elevation: 20 }, { file: expect.stringMatching(/\.webm$/) as string, ...place }, { file: scene.tiles?.[0]?.file, ...place }]);
        expect(scene.sounds).toEqual([{ file: expect.stringMatching(/\.webm$/) as string, ...sound }]);
        const [roof, fire, brook] = [scene.tiles![0]!.file, scene.tiles![1]!.file, scene.sounds![0]!.file];
        expect(copies(data)).toEqual([scene.file, roof, fire, brook].sort());
        const at = (file: string) => readFileSync(join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps', file), 'utf8');
        expect([roof, fire, brook].map(at)).toEqual(['roof', 'fire', 'brook']);
        expect(JSON.stringify(scene)).not.toMatch(/1{64}|2{64}|3{64}/);
        expect(await show({ data, nameFor })).toEqual(scene);
      });

      it('are another scene when a tile changed, which has the same files', async () => {
        const nameFor = names();
        const first = await show({ nameFor });
        const next = await show({ nameFor, map: { ...WITH, scene: { ...WITH.scene, tiles: [{ file: ROOF, ...place, x: 11 }] } } });
        expect(next.file).not.toBe(first.file);
        expect(next.tiles?.[0]?.file).toBe(first.tiles?.[0]?.file);
      });

      it('have another name for a file of another kind with the same in it', async () => {
        const both = { [`${'4'.repeat(64)}.mp4`]: 'x', [`${'4'.repeat(64)}.m4a`]: 'x' };
        const scene = await show({ kept: folder(both), map: { ...WITH, scene: { ...WITH.scene, tiles: [{ file: `${'4'.repeat(64)}.mp4`, ...place }], sounds: [{ file: `${'4'.repeat(64)}.m4a`, ...sound }] } } });
        expect([scene.tiles?.[0]?.file, scene.sounds?.[0]?.file].map((file) => file?.split('.')[1])).toEqual(['mp4', 'm4a']);
      });

      it('are shown without those whose file is gone, which is said, and whole again once it is back', async () => {
        const [nameFor, log] = [names(), vi.fn()];
        const without = await show({ nameFor, log, kept: folder({ [ROOF]: 'roof' }) });
        expect(without.tiles).toHaveLength(2);
        expect(without).not.toHaveProperty('sounds');
        expect(log.mock.calls).toEqual([[expect.stringMatching(/^2 files .*maps:collect/)]]);
        expect((await show({ nameFor })).file).not.toBe(without.file);
      });

      it('are shown without them if it is not known where they are kept', async () => {
        const scene = await show({ kept: undefined, map: WITH, log: vi.fn() });
        expect(scene).toHaveProperty('tiles');
        const maps = createMaps({ folder: folder(), bookFolder: folder(files), foundryData: foundry() }).forGame({ book: () => Promise.resolve([prepared({ prepared: WITH })]) });
        expect(await maps.scene(ID, names())).not.toHaveProperty('tiles');
      });

      it.each([`../${ROOF}`, 'roof.svg', `${'1'.repeat(64)}.html`, `${'1'.repeat(32)}.svg`])('are never shown with a file by a name that no command gave: %s', async (file) => {
        await expect(show({ map: { ...WITH, scene: { ...WITH.scene, tiles: [{ file, ...place }] } } })).rejects.toThrow(MapProblem);
      });
    });

    it('are not shown if there is more in the scene than a map has', async () => {
      const scene = { ...PREPARED.scene, labels: ['TRAITOR'] };
      const maps = library({ maps: [prepared({ prepared: { ...PREPARED, scene } })], files, data: foundry() });
      expect(await maps.has(ID)).toBe(false);
      await expect(maps.scene(ID, names())).rejects.toThrow(MapProblem);
      await expect(maps.scene(ID, names())).rejects.not.toThrow(/TRAITOR/);
    });

    it.each<[string, BookMap['shown']]>([
      ['nothing', null], ['another picture', mill({ file: `${'9'.repeat(64)}.png` }).shown], ['one without squares', mill({ use: 'picture', feet: null }).shown], ['one of an earlier version', mill({ use: undefined }).shown],
    ])('stay so when %s is shown of them now', async (_what, shown) => {
      const maps = library({ maps: [prepared({ shown })], files });
      expect((await maps.search('', 1)).maps).toMatchObject([{ map: ID, walls: true }]);
      expect(await maps.about(ID)).not.toHaveProperty('lookOnly');
    });

    it('stand for the other versions of them, which are not offered', async () => {
      const maps = library({ maps: [ALSO, prepared()], files });
      expect((await maps.search('', 1)).maps.map(({ map }) => map)).toEqual([ID]);
      expect(await maps.has(bookId(ALSO.hash))).toBe(false);
      // The user drew on that one too.
      expect((await library({ maps: [{ ...ALSO, prepared: { ...PREPARED, also: [MILL.hash] } }, prepared()], files }).search('', 1)).total).toBe(2);
    });

    it('are only to look at without the picture that was drawn on, and so are their other versions', async () => {
      const maps = library({ maps: [ALSO, prepared()] });
      expect((await maps.search('', 1)).maps).toMatchObject([{ lookOnly: expect.any(String) as string }, { lookOnly: expect.any(String) as string }]);
      expect((await library({ maps: [prepared({ shown: null })] }).search('', 1)).maps).toEqual([]);
    });
  });

  it('are never for play for walls that the service once made', async () => {
    const walls = { of: 'x', from: 'x', lines: [[1, 1, 9, 1]] as [number, number, number, number][], doors: [], secrets: [], rooms: [], solid: true as const };
    const maps = library({ maps: [mill({ walls })], data: foundry() });
    expect((await maps.search('', 1)).maps).toMatchObject([{ walls: false, lookOnly: expect.any(String) as string }]);
    expect(await maps.about(ID)).not.toHaveProperty('buildings');
    expect(await maps.scene(ID, names())).toMatchObject({ picture: true, walls: [] });
  });

  it('are known by the file of their scene to the game that made it, and to no other', async () => {
    const known = { secretDoors: [], rooms: [{ label: '7', middle: { col: 2, row: 2 } }] };
    const maps = createMaps({ folder: folder() });
    expect(await maps.forGame({ known: (file) => Promise.resolve(file === FILE ? known : undefined) }).known(FILE)).toEqual(known);
    expect(await maps.known(FILE)).toBeUndefined();
  });

  it('are those of the game alone: the library without them has none', async () => {
    expect(await createMaps({ folder: folder(), bookFolder: folder({ [FILE]: picture }) }).has(ID)).toBe(false);
  });
});

describe('the drawn maps of a game', () => {
  const spec = dungeonSchema.parse({ rooms: [{ key: 'hall', size: 'medium' }, { key: 'vault', size: 'small' }], links: [{ from: 'hall', to: 'vault', kind: 'secret' }], entrance: 'hall' });
  const DRAWN = { name: 'c'.repeat(32), spec, seed: 'a seed', layout: layOut(spec, 'a seed') };
  const ID = `drawn:${DRAWN.name}`;
  const FILE = `${DRAWN.name}.webp`;
  const library = (data?: string) => createMaps({ folder: folder(), foundryData: data }).forGame({ drawn: () => Promise.resolve([DRAWN]) });
  const picture = (data: string) => join(data, 'Data', 'assets', 'claude-dungeon-master', 'maps', FILE);

  it('are found by the keys of their rooms, and have walls', async () => {
    const maps = library();
    expect((await maps.search('vault', 1)).maps).toEqual([{ map: ID, description: 'A drawn dungeon with the rooms hall, vault', tags: ['drawn'], squares: `${DRAWN.layout.columns} x ${DRAWN.layout.rows}`, walls: true }]);
    expect(await maps.has(ID)).toBe(true);
  });

  it('are drawn into Foundry under their own name when they are shown, and that once', async () => {
    const data = foundry();
    const nameFor = vi.fn(names());
    const scene = await library(data).scene(ID, nameFor);
    expect(mapSceneSchema.parse(scene)).toEqual({ file: FILE, ...toScene(DRAWN.layout) });
    expect(readFileSync(picture(data)).equals((await draw(DRAWN.layout, DRAWN.seed)).image)).toBe(true);
    // A picture that is there is left, so that a later version of the drawing makes no new scene of the map.
    writeFileSync(picture(data), 'as it was first drawn');
    expect((await library(data).scene(ID, nameFor)).file).toBe(FILE);
    expect(readFileSync(picture(data), 'utf8')).toBe('as it was first drawn');
    expect(nameFor).not.toHaveBeenCalled();
  });

  it('cannot be shown without a Foundry data folder', async () => {
    await expect(library().scene(ID, names())).rejects.toThrow(/FOUNDRY_DATA_PATH/);
  });

  it('tell of their rooms, by their id or the file of their picture', async () => {
    const maps = library();
    for (const known of [ID, FILE]) expect(await maps.rooms(known)).toEqual(summarise(spec, DRAWN.layout));
    expect(await maps.rooms(`${'d'.repeat(32)}.webp`)).toBeUndefined();
    expect(await maps.rooms('cellar.dd2vtt')).toBeUndefined();
  });
});
