import { MODULE_ID, mapSceneSchema } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { type MadeFrom, type NoteTexts, drawnIn, readScene } from './from-foundry';
import { squaresOf } from './rooms';

const MADE: MadeFrom = { map: 12, hash: 'a'.repeat(64), also: [], file: `${'b'.repeat(64)}.png`, picture: 'worlds/maps-prepare/maps/x.webp', width: 1_000, height: 800, gridSize: 100, crop: [0, 0] };
/** As Foundry 13.351 gives a wall, with all that it has. */
const wall = (c: number[], more: object = {}) => ({
  _id: 'w', c, light: 20, move: 20, sight: 20, sound: 20, dir: 0, door: 0, ds: 0, threshold: { light: null, sight: null, sound: null, attenuation: false }, animation: null, flags: {}, ...more,
});
const light = (more: object = {}, config: object = {}) => ({
  _id: 'l', x: 150, y: 250, elevation: 0, rotation: 0, walls: true, vision: false, hidden: false, flags: {},
  config: {
    negative: false, priority: 0, alpha: 0.5, angle: 360, bright: 10, color: '#FFAA00', coloration: 1, dim: 20, attenuation: 0.5, luminosity: 0.5, saturation: 0, contrast: 0, shadows: 0,
    animation: { type: null, speed: 5, intensity: 5, reverse: false }, darkness: { min: 0, max: 1 }, ...config,
  }, ...more,
});
const text = (words: string | undefined, x: number, y: number, more: object = {}) => ({ _id: 'd', text: words, x, y, shape: { type: 'r', width: 100, height: 50, radius: null, points: [] }, hidden: false, ...more });
const scene = (more: object = {}) => ({
  _id: 'scene1', name: 'Map 12 p7', width: 1_000, height: 800, padding: 0, background: { src: MADE.picture, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0 },
  grid: { type: 1, size: 100, distance: 5, units: 'ft' }, environment: { darknessLevel: 0, globalLight: { enabled: true, darkness: { min: 0, max: 1 } } },
  walls: [], lights: [], drawings: [], tokens: [], sounds: [], notes: [], regions: [], tiles: [], flags: { [MODULE_ID]: { prepare: MADE } }, ...more,
});
const drawn = (more: object) => drawnIn(readScene(scene(more))!);
/** What the parts give together has to be a scene that can be sent. */
const isValid = ({ scene: made }: ReturnType<typeof drawn>) => mapSceneSchema.safeParse({ ...made, file: `${'c'.repeat(32)}.png` }).success;

describe('a scene as Foundry gives it', () => {
  it('says what it was made from and what is in it', () => {
    const read = readScene(scene({ tiles: [{ alpha: 0, flags: { [MODULE_ID]: { original: true } } }, { alpha: 1, hidden: false, flags: { [MODULE_ID]: { original: true } } }, { flags: {} }], tokens: [{}], walls: [wall([0, 0, 1, 1])], notes: [{}], regions: [{}], drawings: [text('1', 0, 0), text(' ', 0, 0)] }))!;
    expect(read.made).toEqual(MADE);
    expect(read.found).toEqual({ picture: { file: MADE.picture, x: 0, y: 0, width: 1_000, height: 800 }, grid: { square: true, size: 100, feet: 5 }, walls: 1, lights: 0, others: { tokens: 1, drawings: 1 } });
  });

  it('has no origin if this command did not make it, and is nothing at all if it is no scene', () => {
    expect(readScene(scene({ flags: {} }))?.made).toBeUndefined();
    expect(readScene({ name: 'Map 12' })).toBeUndefined();
  });

  it.each([
    [{ offsetX: 3 }, { x: 3 }], [{ scaleX: 1.1 }, { width: 1_100 }], [{ src: 'other.png' }, { file: 'other.png' }],
  ])('tells of a picture that was moved: %j', (background, picture) => {
    expect(readScene(scene({ background: { ...scene().background, ...background } }))?.found.picture).toMatchObject(picture);
  });

  it('tells of a picture that was turned or taken out', () => {
    expect(readScene(scene({ background: { ...scene().background, rotation: 90 } }))?.found.picture).toBeUndefined();
    expect(readScene(scene({ background: { src: null } }))?.found.picture).toBeUndefined();
  });

  it.each([[{ units: 'm' }, 'feet'], [{ distance: 10 }, 'feet'], [{ type: 2 }, 'square']])('tells of squares that are others: %j', (grid, field) => {
    const { grid: found } = readScene(scene({ grid: { ...scene().grid, ...grid } }))!.found;
    expect(found[field as 'feet']).not.toBe(field === 'feet' ? 5 : true);
  });
});

describe('what the user laid on it for players', () => {
  const tile = { x: 300, y: 400, width: 200, height: 100, hidden: false, flags: {}, texture: { src: 'SECRET/barrel.webp' } };
  const sound = { x: 350, y: 450, radius: 30, volume: 0.5, hidden: false, path: 'SECRET/brook.ogg' };

  it('has its place from the corner of the picture, and is not in the scene until its files are kept', () => {
    const { scene: made, forPlayers } = drawn({ padding: 0.1, background: { ...scene().background, offsetX: 0, offsetY: 0 }, tiles: [tile], sounds: [sound] });
    expect(forPlayers).toMatchObject({ tiles: [{ part: { x: 200, y: 300 } }], sounds: [{ part: { x: 250, y: 350 } }], leftOut: { tiles: {}, sounds: {} } });
    expect(made).not.toHaveProperty('tiles');
    expect(JSON.stringify(made)).not.toMatch(/SECRET/);
  });

  it('does not spoil the scene if something in it is odd, and is counted there and nowhere else', () => {
    const read = readScene(scene({ tiles: [7, { ...tile, flags: 'x' }, { ...tile, hidden: true }, { ...tile, flags: { [MODULE_ID]: { original: true } }, texture: { src: 'original.webp' } }], sounds: [null] }))!;
    expect(read.found.others).toEqual({ tokens: 0, drawings: 0 });
    expect(drawnIn(read).forPlayers.leftOut).toEqual({ tiles: { odd: 2, hidden: 1 }, sounds: { odd: 1 } });
  });
});

describe('what the user drew', () => {
  it('is an empty map if nothing is, with the light of day', () => {
    const { scene: made, secretDoors, labels, findings } = drawn({});
    expect(made).toEqual({ width: 1_000, height: 800, gridSize: 100, feet: 5, walls: [], lights: [], lit: true });
    expect([secretDoors, labels, findings]).toEqual([[], [], []]);
  });

  it('has walls, terrain walls, windows and doors as they were drawn', () => {
    const made = drawn({
      walls: [
        wall([0, 100, 200, 100]), wall([300, 100, 300, 300], { sight: 10, light: 10, sound: 10 }),
        wall([400, 100, 400, 300], { sight: 30, light: 30, threshold: { light: 10, sight: 10, sound: null, attenuation: true } }),
        wall([500, 100, 500, 200], { door: 1, doorSound: 'woodBasic', animation: { type: 'swing' } }), wall([600, 100, 600, 200], { door: 1, ds: 1 }), wall([700, 100, 700, 200], { door: 1, ds: 2 }),
        wall([800, 100, 800, 200], { dir: 1, move: 0 }),
      ],
    });
    const plain = { move: 20, sight: 20, light: 20, sound: 20 };
    expect(made.scene.walls).toEqual([
      { c: [0, 100, 200, 100], ...plain }, { c: [300, 100, 300, 300], ...plain, sight: 10, light: 10, sound: 10 },
      { c: [400, 100, 400, 300], ...plain, sight: 30, light: 30, threshold: { light: 10, sight: 10, sound: null, attenuation: true } },
      { c: [500, 100, 500, 200], ...plain, door: 'closed' }, { c: [600, 100, 600, 200], ...plain, door: 'open' }, { c: [700, 100, 700, 200], ...plain, door: 'locked' },
      { c: [800, 100, 800, 200], ...plain, move: 0, dir: 1 },
    ]);
    expect(isValid(made)).toBe(true);
  });

  it.each([[0, false], [1, false], [2, true]])('has secret doors only as walls like all others, also one that stands open (state %i)', (ds, locked) => {
    const made = drawn({ walls: [wall([0, 100, 200, 100]), wall([200, 100, 300, 100], { door: 2, ds, doorSound: 'stoneRocky', flags: { x: 1 } }), wall([300, 100, 500, 100], { ds: 1, threshold: { light: 5, sight: null, sound: null, attenuation: true } })] });
    expect(made.scene.walls).toEqual([{ c: [0, 100, 500, 100], move: 20, sight: 20, light: 20, sound: 20 }]);
    expect(made.secretDoors).toMatchObject([{ door: [200, 100, 300, 100], locked }]);
    // The rooms are found with the door in its place.
    expect(made.drawn.filter(({ door }) => door === 2)).toHaveLength(1);
    expect(isValid(made)).toBe(true);
  });

  it('is counted from the corner of the picture, if the scene got a margin', () => {
    // A quarter of 1,000 and of 800, up to whole squares.
    const made = drawn({ padding: 0.25, walls: [wall([300, 300, 500, 300])], lights: [light({ x: 400, y: 300 })], drawings: [text('7', 400, 300)] });
    expect(made.scene.walls).toMatchObject([{ c: [0, 100, 200, 100] }]);
    expect(made.scene.lights).toMatchObject([{ x: 100, y: 100 }]);
    expect(made.labels).toEqual([{ text: '7', x: 150, y: 125 }]);
  });

  it('has a light in which Foundry kept nothing for some settings', () => {
    const made = drawn({ lights: [light({}, { coloration: null, alpha: null, dim: null, darkness: { min: null, max: null }, animation: { type: null, speed: null, intensity: null, reverse: null } })] });
    expect(made.scene.lights[0]!).toMatchObject({ config: { dim: 0, bright: 10, darkness: { min: 0, max: 1 }, animation: { type: null } } });
    for (const field of ['coloration', 'alpha']) expect((made.scene.lights[0] as { config: object }).config).not.toHaveProperty(field);
    expect(isValid(made)).toBe(true);
  });

  it('says which secret doors are not drawn well', () => {
    const { findings } = drawn({ walls: [wall([0, 100, 295, 100]), wall([300, 100, 400, 100], { door: 2 }), wall([400, 100, 900, 100]), wall([0, 300, 900, 300]), wall([300, 308, 400, 308], { door: 2 })] });
    expect(findings).toEqual([{ kind: 'shut door', at: { col: 3, row: 3 } }, { kind: 'loose door', at: { col: 3, row: 1 } }]);
  });

  it('ends at the edge of the picture', () => {
    const made = drawn({ walls: [wall([-300, 100, 200, 100]), wall([-300, 100, -100, 100]), wall([900, 700, 1_100, 900]), wall([1_000, 0, 1_000, 900]), wall([50, 50, 50, 50])], lights: [light({ x: -10 })] });
    expect(made.scene.walls.map(({ c }) => c)).toEqual([[0, 100, 200, 100], [900, 700, 1_000, 800], [1_000, 0, 1_000, 800]]);
    expect(made.scene.lights).toEqual([]);
    expect(made.findings).toContainEqual({ kind: 'lights', hidden: 0, outside: 1 });
  });

  it('has lights with their settings, and none that is hidden', () => {
    const made = drawn({ lights: [light({ rotation: 90 }, { animation: { type: 'torch', speed: 3, intensity: 4, reverse: true }, priority: 20_000 }), light({ hidden: true }), light({}, { color: null, animation: { type: 'odd name!', speed: 5, intensity: 5, reverse: false } })] });
    expect(made.scene.lights[0]).toEqual({
      x: 150, y: 250, rotation: 90, walls: true, vision: false,
      config: {
        negative: false, priority: 10_000, alpha: 0.5, angle: 360, bright: 10, dim: 20, color: '#ffaa00', coloration: 1, attenuation: 0.5, luminosity: 0.5, saturation: 0, contrast: 0, shadows: 0,
        animation: { type: 'torch', speed: 3, intensity: 4, reverse: true }, darkness: { min: 0, max: 1 },
      },
    });
    expect(made.scene.lights[1]).toMatchObject({ config: { color: null, animation: { type: null } } });
    expect(made.scene.lights).toHaveLength(2);
    expect(made.findings).toContainEqual({ kind: 'lights', hidden: 1, outside: 0 });
    expect(isValid(made)).toBe(true);
  });

  it('is as light as the scene is, and says so if nobody could see', () => {
    const environment = (darknessLevel: number, enabled: boolean, max = 1) => ({ environment: { darknessLevel, globalLight: { enabled, darkness: { min: 0, max } } } });
    expect(drawn(environment(0.6, true)).scene).toMatchObject({ lit: true, darkness: 0.6 });
    // Foundry turns it off when the scene is darker than that.
    expect(drawn(environment(0.6, true, 0.5)).scene).toMatchObject({ lit: false, darkness: 0.6 });
    expect(drawn(environment(0, false)).findings).toEqual([{ kind: 'dark' }]);
    expect(drawn({ ...environment(0, false), lights: [light()] }).findings).toEqual([]);
  });

  it('has labels where the middle of their words is, hidden ones too, and no drawing without words', () => {
    expect(drawn({ drawings: [text('12', 100, 100), text('start', 0, 0, { hidden: true }), text('  ', 0, 0), text(undefined, 0, 0)] }).labels).toEqual([{ text: '12', x: 150, y: 125 }, { text: 'start', x: 50, y: 25 }]);
  });
});

describe('the places that the user marked', () => {
  const region = (name: string, ...shapes: object[]) => ({ _id: 'r', name, color: '#ff0000', shapes, elevation: { bottom: null, top: null }, behaviors: [], visibility: 0, locked: false, flags: {} });
  const rectangle = (x: number, y: number, width: number, height: number, more: object = {}) => ({ type: 'rectangle', hole: false, x, y, width, height, rotation: 0, ...more });
  const places = (more: object, notes?: NoteTexts) => {
    const made = drawnIn(readScene(scene(more))!, notes);
    return { findings: made.findings, places: made.places.map(({ squares, ...place }) => ({ ...place, squares: squaresOf({ columns: 10 }, { squares }).map(({ col, row }) => `${col},${row}`) })) };
  };
  const squares = (...shapes: object[]) => places({ regions: [region('here', ...shapes)] }).places[0]?.squares;

  it('are regions by their names, with the squares whose middle is in them', () => {
    expect(places({ regions: [region(' 2A \n Stairs\u0007 to 2C ', rectangle(100, 200, 240, 100))] })).toEqual({ places: [{ kind: 'region', name: '2A Stairs to 2C', squares: ['1,2', '2,2'] }], findings: [] });
    expect(places({ regions: [region('x'.repeat(300), rectangle(0, 0, 100, 100))] }).places[0]!.name).toHaveLength(200);
  });

  it.each<[string, object[], string[]]>([
    ['a rectangle that is turned about its middle', [rectangle(100, 200, 300, 100, { rotation: 90 })], ['2,1', '2,2', '2,3']],
    ['an ellipse about its middle', [{ type: 'ellipse', x: 250, y: 250, radiusX: 160, radiusY: 60, rotation: 0 }], ['1,2', '2,2', '3,2']],
    ['an ellipse that is turned', [{ type: 'ellipse', x: 250, y: 250, radiusX: 160, radiusY: 60, rotation: 90 }], ['2,1', '2,2', '2,3']],
    ['a circle', [{ type: 'circle', x: 250, y: 250, radius: 110 }], ['2,1', '1,2', '2,2', '3,2', '2,3']],
    ['a polygon', [{ type: 'polygon', points: [0, 0, 220, 0, 0, 220] }], ['0,0', '1,0', '0,1']],
    ['a hole', [rectangle(0, 0, 300, 100), rectangle(100, 0, 100, 100, { hole: true })], ['0,0', '2,0']],
    ['a hole that is drawn over again', [rectangle(0, 0, 300, 100, { hole: true }), rectangle(0, 0, 300, 100), rectangle(0, 0, 300, 100, { hole: true }), rectangle(100, 0, 100, 100)], ['1,0']],
    ['one that is on no middle', [rectangle(510, 310, 20, 20)], ['5,3']],
    ['small ones beside a large one', [rectangle(300, 300, 200, 100), { type: 'circle', x: 110, y: 110, radius: 20 }, { type: 'circle', x: 710, y: 710, radius: 20 }], ['1,1', '3,3', '4,3', '7,7']],
    ['a long one between the middles', [rectangle(185, 200, 37, 400)], ['2,2', '2,3', '2,4', '2,5']],
    ['a long one that lies across', [rectangle(200, 178, 400, 37)], ['2,1', '3,1', '4,1', '5,1']],
    ['a narrow rest of one with a hole', [rectangle(0, 0, 100, 100), rectangle(20, 20, 60, 60, { hole: true })], ['0,0']],
    ['several that are on no middle', [rectangle(510, 310, 20, 20), rectangle(10, 10, 20, 20)], ['0,0', '5,3']],
    ['one that lies between four middles', [rectangle(50, 50, 100, 100)], ['0,0']],
    ['one that goes over the edge', [rectangle(-500, 700, 650, 900)], ['0,7']],
    ['one that only just reaches over the edge', [rectangle(980, 300, 100, 100)], ['9,3']],
  ])('have the right squares for %s', (_what, shapes, expected) => {
    expect(squares(...shapes)).toEqual(expected);
  });

  it('are counted from the corner of the picture', () => {
    expect(places({ padding: 0.25, regions: [region('here', rectangle(400, 200, 100, 100))], notes: [{ _id: 'n', x: 450, y: 350, text: 'there' }] }).places.map((place) => place.squares)).toEqual([['1,0'], ['1,1']]);
  });

  it('are notes with their own words, or else those of the journal, and its text', () => {
    const note = (_id: string, text: string, more: object = {}) => ({ _id, x: 150, y: 250, text, entryId: 'e', pageId: null, ...more });
    const notes: NoteTexts = { a: { name: 'Journal', text: '<p>Two&nbsp;bolts.</p><p>A @UUID[Item.x]{key}.</p>' }, b: { name: 'Journal' }, c: { name: 'Long', text: `<p>${'word '.repeat(900)}</p>` } };
    const { places: made } = places({ notes: [note('a', 'Lever'), note('b', ''), note('c', '')] }, notes);
    expect(made[0]).toEqual({ kind: 'note', name: 'Lever', text: expect.stringMatching(/^Two bolts\.\s+A key\.$/) as string, squares: ['1,2'] });
    expect(made[1]).toEqual({ kind: 'note', name: 'Journal', squares: ['1,2'] });
    expect(made[2]!.text!.length).toBeLessThanOrEqual(1_000);
  });

  it('are not more than the DM can be told of at once, and that is said', () => {
    const many = places({ regions: Array.from({ length: 103 }, (_, i) => region(`spot ${i}`, rectangle(0, 0, 100, 100))) });
    expect(many.places).toHaveLength(100);
    expect(many.findings).toEqual([{ kind: 'too much marked', places: 3, texts: 0 }]);
    const notes = Array.from({ length: 15 }, (_, i) => ({ _id: `n${i}`, x: 10, y: 10, text: `note ${i}` }));
    const long = places({ notes }, Object.fromEntries(notes.map(({ _id }) => [_id, { text: 'x'.repeat(2_000) }])));
    expect(long.places).toHaveLength(15);
    expect(long.places.reduce((sum, { name, text = '' }) => sum + name.length + text.length, 0)).toBeLessThanOrEqual(12_000);
    expect(long.findings).toEqual([{ kind: 'too much marked', places: 0, texts: long.places.filter(({ text }) => !text).length }]);
    expect(long.places.filter(({ text }) => text)).toHaveLength(11);
  });

  it('are left out with a remark without a name of their own, off the map, or if they are not known here', () => {
    const on = rectangle(0, 0, 100, 100);
    const { places: made, findings } = places({
      regions: [region('Region', on), region('Region (2)', on), region('far', rectangle(2_000, 0, 100, 100)), region('odd', { type: 'spiral' }), region('empty'), region('none', { ...on, hole: true }), 7, region('good', on)],
      notes: [{ _id: 'n', x: 10, y: 10, text: '' }, { _id: 'n', x: -10, y: 10, text: 'far' }, { text: 'odd' }],
    });
    expect(made.map(({ name }) => name)).toEqual(['good']);
    expect(findings).toEqual([{ kind: 'places left out', regions: { nameless: 2, outside: 1, odd: 4 }, notes: { nameless: 1, outside: 1, odd: 1 } }]);
  });
});
