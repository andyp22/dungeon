import { type CommandArgs, type CommandData, LIMITS, MAPS_FOLDER, MODULE_ID, type MapScene, type MapWall, type Square, type WallKind, squareSchema, wallPlaceSchema, withoutGaps } from '@dungeon/shared';
import { CLOSED, DOOR, LOCKED, OPEN, SECRET_DOOR, activeScene, besideWall, findCreature, flagOf, forPlay, inParty, isPicture, named, placeOf, readScene, squares, startedCombat, tokenCreatureId, unitsOf } from './creatures';
import type { Library } from './library';
import { Rejection } from './rejection';
import { withoutSecrets } from './sheets';

const DRAW_MS = 20_000;
const DISPOSITIONS = { friendly: 1, neutral: 0, hostile: -1 };
/** `CONST.DOCUMENT_OWNERSHIP_LEVELS`: nobody sees the sheet, or everyone reads it. */
const NONE = 0;
const OBSERVER = 2;

/** Walls are known only for the scene that this client has drawn. */
export async function drawn(scene: FoundryScene) {
  const until = Date.now() + DRAW_MS;
  while (!canvas.ready || canvas.scene?.id !== scene.id) {
    if (Date.now() > until) throw new Error('The scene was not drawn in time');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function shownScene(): FoundryScene {
  const scene = activeScene();
  if (!scene) throw new Rejection('There is no scene. Show one first, or go on without a map');
  return scene;
}

/** Flags can hold notes of whoever made the scene, and code of other modules reads them. */
const visible = (value: unknown) => (Array.isArray(value) ? (value as { hidden?: boolean }[]).filter(({ hidden }) => !hidden).map((part) => ({ ...part, flags: {} })) : []);

/** `CONST.WALL_SENSE_TYPES.PROXIMITY`: seen through from close by, as a window is. */
const PROXIMITY = 30;
/** Foundry 13.351: a wall that is left as it is stops movement, sight, light and sound. */
const WALLS: Record<WallKind, object> = {
  wall: {},
  door: { door: 1 },
  window: { light: PROXIMITY, sight: PROXIMITY, threshold: { light: 10, sight: 10, attenuation: true } },
  object: { move: 0 },
  secret: { door: SECRET_DOOR },
  locked: { door: DOOR, ds: LOCKED },
};
const DOOR_STATES = { closed: CLOSED, open: OPEN, locked: LOCKED };
function wallOf(wall: MapWall): object {
  if ('kind' in wall) return { c: wall.c, ...WALLS[wall.kind] };
  const { door, ...settings } = wall;
  return { ...settings, ...(door && { door: DOOR, ds: DOOR_STATES[door] }) };
}
const USUAL_FEET = 5;
/** Those with settings of their own have their ranges in feet already. */
const lightOf = (light: MapScene['lights'][number], feet: number): object => {
  if ('config' in light) return light;
  const { x, y, range, color, alpha } = light;
  return { x, y, config: { dim: range * feet, bright: (range * feet) / 2, color, alpha } };
};

/** A scene with no light of its own would show a character without darkvision nothing at all. */
function lighting({ globalLight, ...environment }: { globalLight?: { enabled?: boolean } } = {}, lights: unknown[]) {
  return { ...environment, globalLight: { ...globalLight, enabled: Boolean(globalLight?.enabled) || !lights.length } };
}

const isServed = async (src: string) => (await fetch(src, { method: 'HEAD' })).ok;

/** A tile or a sound that Foundry does not have would be an empty frame or an error for every player. A map is as good to play on without it. */
async function withFile<Part extends { file: string }>(parts: readonly Part[]): Promise<(Omit<Part, 'file'> & { src: string })[]> {
  const files = [...new Set(parts.map(({ file }) => file))];
  const served = new Map(await Promise.all(files.map(async (file) => [file, await isServed(`${MAPS_FOLDER}/${file}`)] as const)));
  return parts.flatMap(({ file, ...part }) => (served.get(file) ? [{ ...part, src: `${MAPS_FOLDER}/${file}` }] : []));
}

/**
 * The scene of a map, made when it is first shown and found again by the random name of its picture.
 * Nothing that players are sent of it says what it is.
 */
async function sceneOfMap({ file, width, height, gridSize, feet = USUAL_FEET, walls, lights, tiles, sounds, lit, darkness, picture, start }: MapScene): Promise<FoundryScene> {
  const made = [...game.scenes].find((scene) => flagOf(scene, 'map') === file);
  if (made) return made;
  const src = `${MAPS_FOLDER}/${file}`;
  // A service that copies into another folder than this Foundry's would give an empty scene.
  if (!(await isServed(src))) {
    throw new Rejection('Foundry does not have the picture of that map. Is FOUNDRY_DATA_PATH the user data folder of this Foundry?');
  }
  const scene = await Scene.implementation.create({
    name: `Map ${file.slice(0, 6)}`,
    active: false,
    width,
    height,
    // So that the places of walls and lights are those in the picture.
    padding: 0,
    background: { src },
    grid: picture ? { type: 0, size: gridSize, distance: 1, units: '' } : { type: 1, size: gridSize, distance: feet, units: 'ft' },
    // With it, players would see nothing where they have no token.
    tokenVision: !picture,
    environment: { globalLight: { enabled: lit }, ...(darkness !== undefined && { darknessLevel: darkness }) },
    walls: walls.map(wallOf),
    lights: lights.map((light) => lightOf(light, feet)),
    ...(tiles && { tiles: (await withFile(tiles)).map(({ src, texture, ...tile }) => ({ ...tile, texture: { ...texture, src }, locked: true, hidden: false })) }),
    ...(sounds && { sounds: (await withFile(sounds)).map(({ src, ...sound }) => ({ ...sound, path: src, hidden: false })) }),
    flags: { [MODULE_ID]: { map: file, ...(picture && { picture }), ...(start && { start }) } },
  });
  if (!scene) throw new Error('Foundry did not make the scene');
  return scene;
}

/** The scene to show, copied from a compendium or made of a map the first time. */
async function sceneFor(args: CommandArgs<'activate_scene'>, library: Pick<Library, 'entry'>): Promise<FoundryScene> {
  if ('sceneId' in args) {
    const scene = game.scenes.get(args.sceneId);
    if (!scene) throw new Rejection('There is no such scene');
    return scene;
  }
  if ('map' in args) return sceneOfMap(args.map);
  const { document, entry } = await library.entry(args.entry, 'Scene');
  const copied = [...game.scenes].find((scene) => flagOf(scene, 'copyOf') === entry);
  if (copied) return copied;
  const data = game.scenes.fromCompendium(document);
  const lights = visible(data.lights);
  // Every player's client is sent all of a scene, hidden or not, so what could tell of the adventure stays behind.
  // Secret doors come along: Foundry draws them as walls for players.
  const made = await Scene.implementation.create({
    ...data,
    active: false, tokens: [], notes: [], regions: [], drawings: [], templates: [], journal: null, journalEntryPage: null, playlist: null, playlistSound: null,
    walls: visible(data.walls), tiles: visible(data.tiles), lights, environment: lighting(data.environment as Parameters<typeof lighting>[0], lights), sounds: visible(data.sounds), flags: { [MODULE_ID]: { copyOf: entry } },
  });
  if (!made) throw new Error('Foundry did not make the scene');
  return made;
}

export async function activateScene(args: CommandArgs<'activate_scene'>, library: Pick<Library, 'entry'>): Promise<CommandData<'activate_scene'>> {
  const scene = await sceneFor(args, library);
  if (!scene.active) await scene.activate();
  await drawn(scene);
  return { id: scene.id, name: named(scene.name), ...(isPicture(scene) && { picture: true as const }) };
}

type Drawing = { _id: string; x: number; y: number; text?: string; hidden?: boolean; shape?: { width?: number | null; height?: number | null } };

/**
 * The words on the map a scene was copied from. They are read from the compendium each time, as
 * whatever is kept on the scene is sent to every player.
 */
async function wordsOf(scene: FoundryScene, library: Pick<Library, 'entry'>): Promise<Drawing[]> {
  const entry = flagOf(scene, 'copyOf');
  if (typeof entry !== 'string') return [];
  const { document } = await library.entry(entry, 'Scene');
  const { drawings = [] } = document.toObject() as { drawings?: Drawing[] };
  return drawings.filter(({ text }) => text);
}

const squareOf = (scene: FoundryScene, { x, y, shape }: Drawing) => squares(scene).under({ x: x + (shape?.width ?? 0) / 2, y: y + (shape?.height ?? 0) / 2 });

/** Each with its square. A label is on the scene under the same id, once it was revealed. */
async function labelsOf(scene: FoundryScene, library: Pick<Library, 'entry'>) {
  try {
    return (await wordsOf(scene, library))
      .slice(0, LIMITS.creatures)
      .map((word) => ({ id: word._id, text: named(word.text), at: squareOf(scene, word), shown: scene.drawings.get(word._id) !== undefined }));
  } catch {
    // Its compendium has been closed or removed. The scene is still there.
    return [];
  }
}

export async function revealLabel({ sceneId, labelId }: CommandArgs<'reveal_label'>, library: Pick<Library, 'entry'>): Promise<CommandData<'reveal_label'>> {
  const scene = game.scenes.get(sceneId);
  const word = scene && (await wordsOf(scene, library)).find(({ _id }) => _id === labelId);
  if (!scene || !word) throw new Rejection('There is no label with that id on this map');
  if (word.hidden) throw new Rejection('That one is a note of the map\'s maker, and not for the players');
  if (!scene.drawings.get(labelId)) {
    const made = await scene.createEmbeddedDocuments('Drawing', [{ ...word, author: game.user.id, locked: true, flags: {} }], { keepId: true });
    if (!made.length) throw new Error('Foundry did not draw the label');
  }
  return { text: named(word.text), at: squareOf(scene, word) };
}

export async function readSceneWithLabels(library: Pick<Library, 'entry'>): Promise<CommandData<'read_scene'>> {
  const read = readScene();
  const scene = activeScene();
  const labels = scene ? await labelsOf(scene, library) : [];
  return read.scene && labels.length ? { ...read, scene: { ...read.scene, labels } } : read;
}

/** How far a gap may be from its wall, in pixels: both were rounded. */
const OFF_WALL = 2;

/** Makes a way through the walls of a map, with a door in it. What was done already is left, so it can be done again. */
async function openWay(scene: FoundryScene, { open, add, door, locked }: Extract<CommandArgs<'reveal_door'>, { door: unknown }>): Promise<FoundryWall | undefined> {
  const walls = [...scene.walls];
  const at = ([x1, y1, x2, y2]: number[]) => walls.find(({ c }) => c.join() === [x1, y1, x2, y2].join() || c.join() === [x2, y2, x1, y1].join());
  const found = at(door);
  const there = found?.door ? found : undefined;
  const cut = walls.flatMap((wall) => {
    const place = wallPlaceSchema.safeParse(wall.c).data;
    const rest = !wall.door && place && withoutGaps(place, open, OFF_WALL);
    return rest ? [{ wall, rest }] : [];
  });
  if (!there && !cut.length) throw new Rejection('There is no such secret door');
  const made = [
    ...(there ? [] : [{ c: door, door: DOOR, ...(locked && { ds: LOCKED }) }]),
    ...[
      ...add.map((c) => ({ c })),
      ...cut.flatMap(({ wall, rest }) => rest.map((c) => {
        const data = wall.toObject();
        delete data._id;
        return { ...data, c };
      })),
    ].filter(({ c }) => !at(c)),
  ];
  // The old walls go last: until then nobody gets or sees through where one is to stay.
  if (made.length) await scene.createEmbeddedDocuments('Wall', made);
  if (cut.length) await scene.deleteEmbeddedDocuments('Wall', cut.map(({ wall }) => wall.id));
  return there;
}

export async function revealDoor(args: CommandArgs<'reveal_door'>): Promise<CommandData<'reveal_door'>> {
  const scene = game.scenes.get(args.sceneId);
  if (!scene) throw new Rejection('There is no such secret door');
  if ('door' in args) {
    const there = await openWay(scene, args);
    return { at: besideWall(scene, { c: args.door }), locked: there ? there.ds === LOCKED : args.locked === true };
  }
  const wall = scene.walls.get(args.doorId);
  if (!wall || (wall.door !== SECRET_DOOR && wall.door !== DOOR)) throw new Rejection('There is no such secret door');
  if (wall.door !== DOOR) await wall.update({ door: DOOR });
  return { at: besideWall(scene, wall), locked: wall.ds === LOCKED };
}

export async function unlockDoor({ sceneId, doorId }: CommandArgs<'unlock_door'>): Promise<CommandData<'unlock_door'>> {
  const scene = game.scenes.get(sceneId);
  const wall = scene?.walls.get(doorId);
  if (!scene || !wall || wall.door !== DOOR) throw new Rejection('There is no locked door with that id');
  if (wall.ds === LOCKED) await wall.update({ ds: CLOSED });
  return { at: besideWall(scene, wall) };
}

const middle = (scene: FoundryScene, square: Square, size = 1): FoundryPoint => {
  const { x, y } = squares(scene).point(square);
  return { x: x + (size * scene.grid.size) / 2, y: y + (size * scene.grid.size) / 2 };
};
const blocked = (from: FoundryPoint, to: FoundryPoint) => CONFIG.Canvas.polygonBackends.move.testCollision(from, to, { type: 'move', mode: 'any' });
const inside = (scene: FoundryScene, { col, row }: Square, size: number) => {
  const { columns, rows } = squares(scene);
  return col >= 0 && row >= 0 && col + size <= columns && row + size <= rows;
};
const spaceOf = (token: FoundryToken) => Math.max(1, Math.ceil(Math.max(token.width, token.height)));

/** Who stands on any of these squares. The dead leave room. */
const standing = (scene: FoundryScene, { col, row }: Square, size: number, except?: FoundryToken) =>
  [...scene.tokens].find((token) => {
    if (token === except || token.hidden || token.actor?.statuses.has('dead')) return false;
    const at = placeOf(token);
    const wide = spaceOf(token);
    return col < at.col + wide && at.col < col + size && row < at.row + wide && at.row < row + size;
  });

/** Whether walls close the middle of a square off from all of its corners, as those of a pillar do. */
function enclosed(scene: FoundryScene, square: Square) {
  const from = middle(scene, square);
  const reach = scene.grid.size * 0.45;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([x = 0, y = 0]) => blocked(from, { x: from.x + x * reach, y: from.y + y * reach }));
}

/** Whether any square under a creature of this size is closed off so. */
const overEnclosed = (scene: FoundryScene, { col, row }: Square, size: number) =>
  Array.from({ length: size * size }, (_, i) => ({ col: col + (i % size), row: row + Math.floor(i / size) })).some((square) => enclosed(scene, square));

/** Free squares, the nearest first, on the same side of the walls as `at`. */
function freeSquares(scene: FoundryScene, at: Square, count: number, size: number): Square[] {
  const { columns, rows } = squares(scene);
  const all = Array.from({ length: columns * rows }, (_, i) => ({ col: i % columns, row: Math.floor(i / columns) }))
    .map((square) => ({ square, distance: Math.hypot(square.col - at.col, square.row - at.row) }))
    .sort((a, b) => a.distance - b.distance);
  const taken: Square[] = [];
  // Where the walls are looked from. A pillar has all of them around it, so what stands beside it is taken.
  const from = (overEnclosed(scene, at, size) && all.find(({ square }) => inside(scene, square, size) && !overEnclosed(scene, square, size))?.square) || at;
  for (const { square } of all) {
    if (taken.length === count) break;
    if (!inside(scene, square, size) || standing(scene, square, size) || overEnclosed(scene, square, size)) continue;
    if (taken.some(({ col, row }) => Math.abs(col - square.col) < size && Math.abs(row - square.row) < size)) continue;
    if ((square.col !== from.col || square.row !== from.row) && blocked(middle(scene, from, size), middle(scene, square, size))) continue;
    taken.push(square);
  }
  if (taken.length < count) throw new Rejection('There is not enough room there');
  return taken;
}

/** `Goblin`, or `Goblin 1` and so on where there are several, never a name that is here already. */
function namesFor(base: string, count: number, used: string[]): string[] {
  const numbers = used.flatMap((name) => (name === base ? [0] : name.startsWith(`${base} `) && /^\d+$/.test(name.slice(base.length + 1)) ? [Number(name.slice(base.length + 1))] : []));
  if (count === 1 && !numbers.length) return [base];
  const first = Math.max(0, ...numbers) + 1;
  return Array.from({ length: count }, (_, i) => `${base} ${first + i}`);
}

/**
 * Brings creatures in, in the open. The kind of monster is copied from the compendium once, when the
 * first of it appears. What an interrupted run of the same command made is found again by its id.
 */
export async function spawn(
  id: string,
  { entry, creatureId, count, name, at, disposition, onMap }: CommandArgs<'spawn'>,
  library: Pick<Library, 'entry'>,
): Promise<CommandData<'spawn'>> {
  const made = (document: { flags?: FoundryFlags }) => flagOf(document, 'spawn') === id;
  const tokensMade = [...game.scenes].flatMap((scene) => [...scene.tokens]).filter(made);
  if (tokensMade.length) return { creatures: tokensMade.map((token) => ({ id: tokenCreatureId(token), name: named(token.name), at: placeOf(token) })) };
  const actorsMade = [...game.actors].filter(made);
  const listed = (actors: FoundryActor[]) => ({ creatures: actors.map((actor) => ({ id: actor.id, name: named(actor.name), at: null })) });
  if (actorsMade.length && !onMap) return listed(actorsMade);

  const scene = onMap ? shownScene() : null;
  forPlay(scene);
  if (scene) await drawn(scene);

  let actor: FoundryActor;
  if (creatureId !== undefined) {
    const found = findCreature(creatureId);
    if (inParty(found.actor)) {
      if (found.token) throw new Rejection(`${found.name} is on the map already`);
      if (!scene) throw new Rejection(`${found.name} needs no map to take part`);
      if (count !== 1) throw new Rejection(`There is only one ${found.name}`);
    }
    // Of an unlinked token, the actor it is a copy of.
    actor = game.actors.get(found.token?.actorId ?? found.actor.id) ?? found.actor;
  } else {
    const { document, entry: source } = await library.entry(entry ?? '', 'Actor');
    const base = [...game.actors].find((candidate) => flagOf(candidate, 'kindOf') === source);
    if (scene && base) actor = base;
    else {
      const names = scene ? [document.name ?? ''] : namesFor(name ?? document.name ?? '', count, [...game.actors].map((other) => other.name));
      const data = names.map((called) => {
        const _id = foundry.utils.randomID();
        return {
          ...withoutSecrets({ ...game.actors.fromCompendium(document), name: called }),
          _id,
          ownership: { default: NONE },
          folder: null,
          flags: { [MODULE_ID]: { own: _id, ...(scene ? { kindOf: source } : { spawn: id }) } },
        };
      });
      const actors = await Actor.implementation.create(data, { keepId: true });
      if (actors.length !== names.length) throw new Error('Foundry did not make the creatures');
      if (!scene) return listed(actors);
      const [first] = actors;
      if (!first) throw new Error('Foundry did not make the creatures');
      actor = first;
    }
  }
  if (!scene) throw new Rejection('That creature is here already');

  const party = inParty(actor);
  const prototype = (await actor.getTokenDocument()).toObject();
  const size = Math.max(1, Math.ceil(Number(prototype.width ?? 1)));
  const { columns, rows } = squares(scene);
  // A drawn map says where to begin: its middle can be solid rock.
  const start = squareSchema.safeParse(flagOf(scene, 'start')).data;
  const places = freeSquares(scene, at ?? start ?? { col: Math.floor(columns / 2), row: Math.floor(rows / 2) }, count, size);
  const names = party ? [actor.name] : namesFor(name ?? actor.name, count, [...scene.tokens].map((token) => token.name));
  // Whoever comes in during a fight belongs to it.
  const fought = !party && startedCombat() !== undefined;
  const tokens = await scene.createEmbeddedDocuments('Token', places.map((square, i) => {
    const _id = foundry.utils.randomID();
    return {
      ...prototype,
      _id,
      name: names[i] ?? actor.name,
      ...squares(scene).point(square),
      hidden: false,
      actorLink: party,
      disposition: DISPOSITIONS[disposition],
      flags: { ...(prototype.flags as object | undefined), [MODULE_ID]: { spawn: id, own: `${scene.id}.${_id}`, ...(fought && { fought }) } },
    };
  }), { keepId: true });
  if (tokens.length !== count) throw new Error('Foundry did not put them on the map');
  return { creatures: tokens.map((token) => ({ id: tokenCreatureId(token), name: named(token.name), at: placeOf(token) })) };
}

/** A party member from a compendium, whose sheet everyone may read. */
export async function createCompanion(id: string, { entry, name }: CommandArgs<'create_companion'>, library: Pick<Library, 'entry'>): Promise<CommandData<'create_companion'>> {
  const known = [...game.actors].find((actor) => flagOf(actor, 'spawn') === id);
  if (known) return { id: known.id, name: named(known.name) };
  const { document } = await library.entry(entry, 'Actor');
  const own = name ?? document.name ?? '';
  const data = withoutSecrets({ ...game.actors.fromCompendium(document), name: own });
  const [actor] = await Actor.implementation.create([{
    ...data,
    folder: null,
    ownership: { default: OBSERVER },
    prototypeToken: { ...(data.prototypeToken as object), actorLink: true, disposition: DISPOSITIONS.friendly },
    flags: { [MODULE_ID]: { companion: true, spawn: id } },
  }]);
  if (!actor) throw new Error('Foundry did not make the companion');
  return { id: actor.id, name: named(actor.name) };
}

export async function moveToken({ creatureId, path }: CommandArgs<'move_token'>): Promise<CommandData<'move_token'>> {
  const { token, actor, name } = findCreature(creatureId);
  if (!token) throw new Rejection(`${name} has no token on the map`);
  const scene = token.parent;
  forPlay(scene);
  const size = spaceOf(token);
  const from = placeOf(token);
  const to = path.at(-1) ?? from;
  const speed = actor.system.attributes.movement?.walk ?? null;
  const units = unitsOf(scene);
  if (to.col === from.col && to.row === from.row && path.length === 1) return { name, from, to, distance: 0, units, speed };
  await drawn(scene);

  let last = from;
  let steps = 0;
  for (const square of path) {
    if (!inside(scene, square, size)) throw new Rejection('That is off the map');
    if (blocked(middle(scene, last, size), middle(scene, square, size))) throw new Rejection(`A wall is in the way between ${last.col},${last.row} and ${square.col},${square.row}. Go around it`);
    // Every step costs the same, diagonal or not, as in the 2014 rules without the variant.
    steps += Math.max(Math.abs(square.col - last.col), Math.abs(square.row - last.row));
    last = square;
  }
  const other = standing(scene, to, size, token);
  if (other) throw new Rejection(`${named(other.name)} stands there`);
  await token.move(path.map((square) => squares(scene).point(square)), { showRuler: false });
  const there = placeOf(token);
  if (there.col !== to.col || there.row !== to.row) throw new Error(`${name} was stopped on the way, at ${there.col},${there.row}`);
  // On squares every step costs the same, as above. Hexes are Foundry's to measure.
  const distance = scene.grid.isHexagonal ? scene.grid.measurePath([from, ...path].map(squares(scene).offset)).distance : steps * scene.grid.distance;
  return { name, from, to, distance, units, speed };
}
