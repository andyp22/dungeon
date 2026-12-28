/**
 * The mechanical half of `/prepare-session` (`npm run maps:paint -- <command>`). The user is also the
 * player, and what a map shows is story. So no command prints it, not even in a refusal: it goes into
 * a file that only the subagent that paints may open.
 */
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Database } from '../db/client';
import { type MapWish, gameStore, gamesWithWishes } from '../db/store';
import { PAINT_SHAPES } from '../dm/plan';
import { PaintRefused, type Download, downloadPicture } from './download';
import { STYLE_FILE, STYLE_TEST, promptFor, readStyle, styleSchema, testPrompt } from './style';

export interface PaintContext extends Download {
  db: Database;
  /** The committed art: the style, and the painted maps in `maps/`. */
  artDir: string;
  /** Where the list of what to paint is written. Gitignored: it holds story. */
  listDir: string;
  log: (line: string) => void;
}

export const LIST_FILE = 'maps-to-paint.json';

const USAGE = `Usage: npm run maps:paint -- <command>
  status                                  how many maps each game wants, and whether a style is approved
  style [--words <style>]                 the approved style, or the prompt that tries one
  style-save --model <id> --words <style> [--setting key=value ...] [--reference <id>] [--picture <https address>]
  subagent-list <game>                    FOR THE PAINTING SUBAGENT ALONE: writes what to paint into a file
  start <game> <name>                     before a map is generated
  submitted <game> <name> <generationId>  as soon as it has been asked for
  save <game> <name> <https address>      downloads and keeps the picture
  release <game> <name> [--drop-generation]
                                          lets a map be generated again, which is paid for again
  done                                    removes the file that subagent-list wrote`;

const usage = () => new PaintRefused(USAGE);
const gameName = ({ worldId, userId }: { worldId: string; userId: string }) => `${worldId}/${userId}`;
const printable = (text: string) => text.replace(/[^\w ./-]/g, '?');

/** The games that have wishes, with the store of each. */
async function games(db: Database) {
  return (await gamesWithWishes(db)).map((game) => ({ name: gameName(game), store: gameStore(db, game) }));
}

async function gameOf(db: Database, name: string | undefined) {
  const found = (await games(db)).find((game) => game.name === name);
  if (!found) throw new PaintRefused('There is no game of that name with maps. Run status to see them.');
  return found;
}

async function wishOf(db: Database, game: string | undefined, name: string | undefined) {
  const { store } = await gameOf(db, game);
  const all = await store.mapWishes();
  const wish = all.find((each) => each.name === name);
  if (!wish) throw new PaintRefused('That game wants no map of that name.');
  return { store, wish, all };
}

const unpainted = (wishes: MapWish[]) => wishes.filter(({ painted }) => !painted);

/** Whether a map was painted and its picture is not here any more. */
async function gone(artDir: string, { painted }: MapWish): Promise<boolean> {
  if (!painted) return false;
  const file = await stat(join(artDir, 'maps', painted.file)).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  return !file;
}

async function lostOf(artDir: string, wishes: MapWish[]): Promise<MapWish[]> {
  const which = await Promise.all(wishes.map((wish) => gone(artDir, wish)));
  return wishes.filter((_, at) => which[at]);
}

const byShape = (wishes: MapWish[]) => {
  const of = (shape: MapWish['shape']) => wishes.filter((wish) => wish.shape === shape).length;
  return `(${of('wide')} wide, ${of('tall')} tall, ${of('square')} square)`;
};

async function status({ db, artDir, log }: PaintContext) {
  const lines = [];
  for (const { name, store } of await games(db)) {
    const wishes = await store.mapWishes();
    const open = unpainted(wishes);
    const lost = await lostOf(artDir, wishes);
    if (!open.length && !lost.length) continue;
    const begun = open.filter(({ started }) => started);
    const recorded = begun.filter(({ generationId }) => generationId !== null).length;
    lines.push(
      `${printable(name)}: ${open.length} to paint ${byShape(open)}` +
        (begun.length ? `, ${begun.length} begun and not saved, ${recorded} of them with a generation id` : '') +
        (lost.length ? `, ${lost.length} painted whose picture is gone ${byShape(lost)}` : ''),
    );
  }
  log(lines.length ? lines.join('\n') : 'There is nothing to paint.');
  const style = await readStyle(artDir);
  log(style ? `Style: approved, model ${style.model}.` : 'Style: not approved yet.');
}

async function style({ artDir, log }: PaintContext, words: string | undefined) {
  if (words !== undefined) {
    log(`To try this style, generate one picture at ${PAINT_SHAPES.wide.aspect} with this prompt:\n\n${testPrompt(words)}`);
    return;
  }
  const saved = await readStyle(artDir);
  if (!saved) {
    log('No style is approved yet.');
    return;
  }
  log(JSON.stringify(saved, null, 2));
}

interface StyleValues {
  model?: string | undefined;
  words?: string | undefined;
  setting?: string[] | undefined;
  reference?: string | undefined;
  picture?: string | undefined;
}

async function styleSave(context: PaintContext, { model, words, setting, reference, picture }: StyleValues) {
  const settings = setting?.map((pair) => {
    const at = pair.indexOf('=');
    if (at < 1) throw usage();
    return [pair.slice(0, at), pair.slice(at + 1)] as const;
  });
  const parsed = styleSchema.safeParse({ model, words, ...(settings && { settings: Object.fromEntries(settings) }), ...(reference !== undefined && { reference }) });
  if (!parsed.success) throw usage();
  const test = picture === undefined ? undefined : await downloadPicture(picture, context);
  await mkdir(context.artDir, { recursive: true });
  if (test) await writeFile(join(context.artDir, `${STYLE_TEST}.${test.kind}`), test.image);
  await writeFile(join(context.artDir, STYLE_FILE), `${JSON.stringify(parsed.data, null, 2)}\n`);
  context.log('The style is saved.');
}

/** What a painting subagent is to do with a wish. */
function item({ name, picture, shape, started, generationId, painted }: MapWish, words: string) {
  const asked = { aspect: PAINT_SHAPES[shape].aspect, prompt: promptFor(picture, words) };
  // Painted, and in the list only because its picture is gone.
  if (painted) return { name, state: 'missing', ...(generationId !== null && { generationId }), ...asked };
  if (generationId !== null) return { name, state: 'recorded', generationId };
  if (started) return { name, state: 'unconfirmed' };
  return { name, state: 'new', ...asked };
}

async function list({ db, artDir, listDir, log }: PaintContext, game: string | undefined) {
  const { name, store } = await gameOf(db, game);
  const saved = await readStyle(artDir);
  if (!saved) throw new PaintRefused('No style is approved yet: try one and keep it with style-save first.');
  const wishes = await store.mapWishes();
  const open = [...unpainted(wishes), ...(await lostOf(artDir, wishes))];
  if (!open.length) {
    log('There is nothing to paint.');
    return;
  }
  const { words, ...painter } = saved;
  const path = resolve(listDir, LIST_FILE);
  await mkdir(listDir, { recursive: true });
  await writeFile(path, `${JSON.stringify({ game: name, ...painter, maps: open.map((wish) => item(wish, words)) }, null, 2)}\n`);
  log(`${open.length} ${open.length === 1 ? 'map' : 'maps'} to paint, listed in a file for the painting subagent alone: ${path}`);
}

async function start({ db, artDir, log }: PaintContext, game: string | undefined, name: string | undefined) {
  const { store, wish } = await wishOf(db, game, name);
  const outcome = await store.startPainting(wish.name);
  if (outcome === 'go') {
    log('Go: generate it once, and record the generation id with submitted before waiting for it.');
    return;
  }
  const why = {
    painted: (await gone(artDir, wish))
      ? 'its picture is gone. Fetch it with its generation id and save it. Only if it cannot be had, and on the user\'s yes to paying again, release it with --drop-generation first'
      : 'it is painted already',
    recorded: 'it has been asked for already: fetch the result of its generation id and save it',
    started: 'it was begun before and no generation id was recorded, so it may have been paid for',
    unknown: 'there is no such map',
  }[outcome];
  throw new PaintRefused(`Do not generate: ${why}.`);
}

async function submitted({ db, log }: PaintContext, game: string | undefined, name: string | undefined, generationId: string | undefined) {
  if (!generationId || !/^[\w.:-]{1,200}$/.test(generationId)) throw new PaintRefused('Give the generation id as the painter gave it.');
  const { store, wish } = await wishOf(db, game, name);
  if (!(await store.recordGeneration(wish.name, generationId))) {
    throw new PaintRefused('Not recorded: run start for it first. It is also refused if it is painted or another id is kept.');
  }
  log('Recorded.');
}

async function save(context: PaintContext, game: string | undefined, name: string | undefined, address: string | undefined) {
  if (address === undefined) throw usage();
  const { store, wish, all } = await wishOf(context.db, game, name);
  const lost = await gone(context.artDir, wish);
  if (wish.painted && !lost) {
    context.log('It is saved already, and nothing was changed.');
    return;
  }
  const { image, kind, width, height } = await downloadPicture(address, context);
  // The long side has the squares of the shape asked for, and the other those that the picture came out with.
  const long = Math.max(PAINT_SHAPES[wish.shape].columns, PAINT_SHAPES[wish.shape].rows);
  const short = Math.max(1, Math.round((long * Math.min(width, height)) / Math.max(width, height)));
  const [columns, rows] = width >= height ? [long, short] : [short, long];
  const folder = join(context.artDir, 'maps');
  const file = `${wish.name}.${kind}`;
  await mkdir(folder, { recursive: true });
  // Never half a picture under its name.
  await writeFile(join(folder, `${file}.tmp`), image);
  await rename(join(folder, `${file}.tmp`), join(folder, file));
  await store.finishPainting(wish.name, { file, columns, rows }, { replace: lost });
  context.log(`Saved. ${unpainted(all).filter((each) => each.name !== wish.name).length} still to paint in this game.`);
}

async function release({ db, artDir, log }: PaintContext, game: string | undefined, name: string | undefined, dropGeneration: boolean) {
  const { store, wish } = await wishOf(db, game, name);
  const lost = await gone(artDir, wish);
  if (wish.painted && !lost) throw new PaintRefused('It is painted already.');
  if (wish.generationId !== null && !dropGeneration) {
    throw new PaintRefused(
      'Not released: a generation is recorded, which was paid for. Fetch that one and save it. To give it up and pay for another, only if the painter reports it failed or on the user\'s yes, add --drop-generation.',
    );
  }
  await store.releasePainting(wish.name, { dropGeneration, gone: lost });
  log('Released: it can be started again.');
}

async function done({ listDir, log }: PaintContext) {
  await rm(join(listDir, LIST_FILE), { force: true });
  log('The list of what to paint is removed.');
}

export async function paint(context: PaintContext, argv: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        model: { type: 'string' },
        words: { type: 'string' },
        setting: { type: 'string', multiple: true },
        reference: { type: 'string' },
        picture: { type: 'string' },
        'drop-generation': { type: 'boolean', default: false },
      },
    });
  } catch {
    // Its message quotes the argument.
    throw usage();
  }
  const { values, positionals: [command, ...rest] } = parsed;
  const [first, second, third] = rest;
  switch (command) {
    case 'status':
      return status(context);
    case 'style':
      return style(context, values.words);
    case 'style-save':
      return styleSave(context, values);
    case 'subagent-list':
      return list(context, first);
    case 'start':
      return start(context, first, second);
    case 'submitted':
      return submitted(context, first, second, third);
    case 'save':
      return save(context, first, second, third);
    case 'release':
      return release(context, first, second, values['drop-generation']);
    case 'done':
      return done(context);
    default:
      throw usage();
  }
}
