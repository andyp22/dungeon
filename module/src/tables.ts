import { type CommandArgs, type CommandData, LIMITS, clip, diceTerms, htmlToText } from '@dungeon/shared';
import type { Library } from './library';
import { Rejection } from './rejection';

/** How often to roll again where a number has no row. Of the tables tried, at most one face had none. */
const TRIES = 100;
/** `[[1d4]]` and `[[/r 1d4]]`, as `dnd5e` writes dice into a text. */
const INLINE = /\[\[(?:\/r )?([^\]/]+)\]\]/g;

interface Result {
  range?: number[];
  name?: string;
  description?: string;
  /** How a result was written before Foundry 13. */
  text?: string;
  documentUuid?: string;
}

const roll = async (formula: string) => (await new Roll(formula).evaluate({ allowInteractive: false })).total;

/** Dice and whole numbers are rolled. Anything else is left as it is written. */
async function withDice(text: string) {
  let out = '';
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [written, formula = ''] = match;
    out += text.slice(from, match.index) + (diceTerms(formula) ? await roll(formula) : written);
    from = match.index + written.length;
  }
  return out + text.slice(from);
}

const line = ({ name, description, text, documentUuid }: Result) =>
  [name, htmlToText(description || text || ''), documentUuid && `[${documentUuid}]`].filter(Boolean).join(' ');

/**
 * Rolls a table of a compendium without importing it or showing anything, and gives the result it
 * lands on, so that the DM need not read the whole table.
 */
export async function rollTable({ entry }: CommandArgs<'roll_table'>, library: Pick<Library, 'entry'>): Promise<CommandData<'roll_table'>> {
  const { document } = await library.entry(entry, 'RollTable');
  const { formula, results = [] } = document.toObject() as { formula?: string; results?: Result[] };
  if (!formula || !results.length) throw new Rejection('That table cannot be rolled: read it and choose');
  for (let tries = 0; tries < TRIES; tries++) {
    const total = await roll(formula);
    const rows = results.filter(({ range: [from = 0, to = 0] = [] }) => from <= total && total <= to);
    if (!rows.length) continue;
    const text = await withDice(rows.map(line).join('\n'));
    return { name: clip(document.name ?? '', LIMITS.name), total, text: clip(text, LIMITS.pageText) };
  }
  throw new Rejection('That table gave no result: read it and choose');
}
