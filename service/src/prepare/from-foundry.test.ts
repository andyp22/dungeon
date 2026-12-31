import { MODULE_ID, mapSceneSchema } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { type MadeFrom, drawnIn, readScene } from './from-foundry';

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
    const read = readScene(scene({ tiles: [{ alpha: 0, flags: { [MODULE_ID]: { original: true } } }, { alpha: 1, hidden: false, flags: { [MODULE_ID]: { original: true } } }, { flags: {} }], tokens: [{}], walls: [wall([0, 0, 1, 1])] }))!;
    expect(read.made).toEqual(MADE);
    expect(read.found).toEqual({ picture: { file: MADE.picture, x: 0, y: 0, width: 1_000, height: 800 }, grid: { square: true, size: 100, feet: 5 }, walls: 1, lights: 0, others: { tokens: 1, sounds: 0, notes: 0, regions: 0, tiles: 1 } });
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
