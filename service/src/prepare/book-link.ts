// Finds where the book tells of each room of a prepared map: by the numbered paragraphs in the pages that the user gave.
// Nothing here is printed: the user is also the player.
import { LIMITS, pagesOf } from '@dungeon/shared';
import type { BookSection } from '../adventure/reading';
import type { Finding } from './findings';
import type { PagesOfMap } from './prepared';
import { labelKey } from './rooms';
import type { Pages } from './scene-name';

export interface PlaceInBook {
  label: string;
  /** As `readBook` takes them. Not there if the pages have no text. */
  section?: string;
  page?: number;
  /** Whether the text of this very room was found. If not, it is the nearest that is known: the room that it is a part of, or the first section of the pages. */
  exact: boolean;
}

/** `file` may also be the hash of the file, which stays the same when others are added. */
export type BookPages = Omit<Pages, 'file'> & { file?: number | string };

/** As in `reading.ts`, whose tests and those of this file hold them together. */
const refOf = ({ file, number }: BookSection) => `${file.slice(0, 12)}:${number}`;

/** The files with text, counted from 1 in the order of the sections, by which the user names them. */
export function filesOf(sections: readonly BookSection[]): { number: number; file: string; role: BookSection['role'] }[] {
  const roles = new Map(sections.map(({ file, role }) => [file, role]));
  return [...roles].map(([file, role], i) => ({ number: i + 1, file, role }));
}

/** A line that may be the heading of a room. */
interface Heading {
  section: BookSection;
  /** Where in its text. */
  offset: number;
  key: string;
  prefix: string;
  number: number;
  suffix: string;
  isTitle: boolean;
  /** How much it looks like one. */
  score: number;
  inChain: boolean;
}

/** A number, with a letter before or after it, that nothing else stands before but odd marks of a scan. Not "+1". */
const NUMBERED = /^[^\p{L}\p{N}+]{0,6}(?:(?:area|room|location)\s+)?([A-Za-z]{0,2})([1-9]\d{0,2})([A-Za-z]?)(?![\p{L}\p{N}])\s*([.:)–—-]?)\s*(.*)$/iu;
const MONTH = /^(?:january|february|march|april|may|june|july|august|september|october|november|december)\b,?\s*(?:\d|$)/i;
/** Lines that begin no further apart than this may be rows of a table. */
const ROW = 90;
/** The least such rows, from 1 or 2 on, that are one. */
const TABLE = 3;
const SCORES = { titleCase: 3, loose: 1, capitals: 1, sectionTitle: 3, table: -5, otherPages: -3, neighbour: 2, least: 2 };

/** How much the words behind a number look like the name of a room. Nothing if they do not. */
function nameScore(rest: string): { score: number; capitals: boolean } | undefined {
  const [, name = '', behind = ''] = /^["'“‘]?(.*?)(?:[.:!?](?=\s|$)(.*))?$/u.exec(rest) ?? [];
  const words = name.split(/\s+/).filter(Boolean);
  if (!/^\p{Lu}/u.test(name) || name.length > 60 || words.length > 9 || MONTH.test(rest)) return undefined;
  const letters = name.replace(/[^\p{L}]/gu, '');
  const capitals = letters.length >= 3 && letters.replace(/[^\p{Lu}]/gu, '').length > letters.length * 0.75;
  const long = words.filter((word) => word.replace(/[^\p{L}]/gu, '').length >= 4);
  const large = long.filter((word) => /^[^\p{L}]*\p{Lu}/u.test(word));
  if (long.length ? large.length >= long.length * 0.8 : words.length <= 2) return { score: SCORES.titleCase + (capitals ? SCORES.capitals : 0), capitals };
  // Only its first word is large: a name if it stands alone, and not a sentence.
  return behind || /[.!?]$/.test(rest) ? undefined : { score: SCORES.loose, capitals };
}

function headingOf(line: string, isTitle: boolean): Pick<Heading, 'key' | 'prefix' | 'number' | 'suffix' | 'score'> | undefined {
  const [found, before = '', digits, after = '', mark, rest = ''] = NUMBERED.exec(line.trim()) ?? [];
  const named = found && nameScore(rest);
  // Without a mark it is a number of something, but for a line in capitals.
  if (!named || (!mark && !isTitle && !named.capitals)) return undefined;
  const [prefix, suffix] = [before.toLowerCase(), after.toLowerCase()];
  return { key: `${prefix}${digits}${suffix}`, prefix, number: Number(digits), suffix, score: named.score + (isTitle && mark ? SCORES.sectionTitle : 0) };
}

/** Its lines that begin with a number, whatever they are, and those of them that may be headings. */
function readSection(section: BookSection, before: BookSection | undefined, { from, to }: BookPages) {
  const lines: { offset: number; number: number; heading: ReturnType<typeof headingOf> }[] = [];
  let offset = 0;
  for (const line of section.text.split('\n')) {
    const number = NUMBERED.exec(line.trim())?.[2];
    if (number) lines.push({ offset, number: Number(number), heading: headingOf(line, false) });
    offset += line.length + 1;
  }
  const inTable = new Set<number>();
  for (let i = 0; i < lines.length; ) {
    const first = i++;
    while (i < lines.length && lines[i]!.offset - lines[i - 1]!.offset <= ROW) i++;
    // Short rooms may be as close, but tables begin at the beginning.
    if (i - first >= TABLE && lines[first]!.number <= 2) for (let row = first; row < i; row++) inTable.add(row);
  }

  // A long section that was cut has its title on every part.
  const isCut = before?.title === section.title && before.above.join('\n') === section.above.join('\n');
  const titles = isCut ? [] : [section.title, ...section.also].flatMap((title) => {
    const heading = headingOf(title, true);
    return heading ? [{ ...heading, section, offset: 0, isTitle: true, inChain: false }] : [];
  });
  const isPage = (at: number) => {
    // Where the pages of a section change is not known.
    const page = section.page + (at / (section.text.length || 1)) * (section.lastPage - section.page + 1);
    return section.page === section.lastPage || (page >= from - 0.5 && page <= to + 1.5);
  };
  const headings: Heading[] = [
    ...titles,
    ...lines.flatMap(({ offset: at, heading }, i) => {
      // The title is in the text as well.
      if (!heading || titles.some(({ key }) => key === heading.key && at < section.title.length + 40)) return [];
      return [{ ...heading, section, offset: at, isTitle: false, inChain: false, score: heading.score + (inTable.has(i) ? SCORES.table : 0) }];
    }),
  ].map((heading) => ({ ...heading, score: heading.score + (isPage(heading.offset) ? 0 : SCORES.otherPages) }));
  return { lines: lines.length, headings };
}

const follows = (a: Heading, b: Heading) => b.number === a.number + 1 || (b.number === a.number && b.suffix > a.suffix);

/** Marks those that run in sequence through the pages, by the best of all such sequences, and adds to the score of those beside their neighbours. */
function chain(headings: Heading[]): Heading[] {
  const chained: Heading[] = [];
  for (const prefix of new Set(headings.map((heading) => heading.prefix))) {
    const some = headings.filter((heading) => heading.prefix === prefix && heading.score > 0);
    const best: { sum: number; before: number }[] = [];
    some.forEach((heading, i) => {
      let [sum, before] = [0, -1];
      for (let k = 0; k < i; k++) {
        const other = some[k]!;
        if (other.number > heading.number || (other.number === heading.number && other.suffix >= heading.suffix)) continue;
        const more = best[k]!.sum + (follows(other, heading) ? SCORES.neighbour : -Math.min(1, (heading.number - other.number) / 10));
        if (more > sum) [sum, before] = [more, k];
      }
      best.push({ sum: sum + heading.score, before });
    });
    let at = best.reduce((top, { sum }, i) => (top < 0 || sum > best[top]!.sum ? i : top), -1);
    const found: Heading[] = [];
    for (; at >= 0; at = best[at]!.before) found.unshift(some[at]!);
    const beside = found.map((heading, i) => (i > 0 && follows(found[i - 1]!, heading)) || (i + 1 < found.length && follows(heading, found[i + 1]!)));
    found.forEach((heading, i) => {
      heading.inChain = true;
      if (beside[i]) heading.score += SCORES.neighbour;
    });
    chained.push(...found);
  }
  return chained.filter(({ score }) => score >= SCORES.least);
}

function findHeadings(sections: readonly BookSection[], pages: BookPages) {
  const inPages = sections.filter(({ page, lastPage }) => page <= pages.to && lastPage >= pages.from);
  const read = inPages.map((section) => readSection(section, sections.find(({ number }) => number === section.number - 1), pages));
  const headings = read.flatMap((each) => each.headings);
  const inSequence = chain(headings);
  return { inPages, lines: read.reduce((sum, { lines }) => sum + lines, 0), headings: headings.filter(({ score }) => score >= SCORES.least), inSequence };
}

const plain = (text: string) => ` ${text.normalize('NFKD').replace(/[\p{M}'’]/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** The page of a section, as `readBook` cuts it, with what is at that place in its text. */
function pageAt({ text }: BookSection, offset: number): number {
  let end = 0;
  return Math.max(1, pagesOf(text, LIMITS.pageText).findIndex((page) => (end += page.length) > offset) + 1);
}

/** The sections of one file in their order, or what is wrong with the pages. `last` is the last page of the file, if that is known: the sections only tell of pages with text. */
function sectionsFor(sections: readonly BookSection[], { from, to, file }: BookPages, last?: number): { file: string; own: BookSection[] } | { problem: Finding } {
  const files = filesOf(sections);
  const found = files.find((each) => (file === undefined ? each.role === 'book' : each.file === file || each.number === file));
  if (!found) return { problem: { kind: 'no file', file: typeof file === 'number' ? file : 1 } };
  const own = sections.filter((section) => section.file === found.file).sort((a, b) => a.number - b.number);
  const most = last ?? own.reduce((max, { lastPage }) => Math.max(max, lastPage), 0);
  const wrong = [from, to].find((page) => page < 1 || page > most);
  return wrong === undefined ? { file: found.file, own } : { problem: { kind: 'no page', page: wrong } };
}

/** Whether both tell of the same place, or may do so: one without pages may be of any, and a room can begin at the foot of the page before. */
export const mayShare = (one: PagesOfMap | undefined, other: PagesOfMap | undefined): boolean => !one || !other || (one.file === other.file && one.from <= other.to + 1 && other.from <= one.to + 1);

/** `labels` are those of the rooms. The place of each is found anew whenever it is needed: a new import may cut the sections differently, so only the file and the pages are to be stored. `elsewhere` are labels of rooms that are known to be on other maps. */
export function linkRooms(sections: readonly BookSection[], pages: BookPages, labels: readonly string[], { pages: last, elsewhere = [] }: { pages?: number; elsewhere?: readonly string[] } = {}): { file?: string; places: PlaceInBook[]; findings: Finding[] } {
  const chosen = sectionsFor(sections, pages, last);
  if ('problem' in chosen) return { places: [], findings: [chosen.problem] };
  const { inPages, headings, inSequence } = findHeadings(chosen.own, pages);
  const place = (section: BookSection, offset = 0) => ({ section: refOf(section), page: pageAt(section, offset) });
  const headed = (key: string) => {
    const worth = ({ score, inChain }: Heading) => score + (inChain ? SCORES.neighbour : 0);
    const best = headings.filter((heading) => heading.key === key).reduce<Heading | undefined>((top, heading) => (!top || worth(heading) > worth(top) ? heading : top), undefined);
    return best && place(best.section, best.offset);
  };
  // "B1", "B2": where all have the same letter, a label may do without it.
  const [prefix = '', ...others] = new Set(headings.map((heading) => heading.prefix));
  const keyOf = (label: string) => labelKey(label).replace(/\s/g, '').replace(/^(?=\d)/, others.length ? '' : prefix);
  const wholeOf = (key: string) => key.replace(/(\d)[a-z]$/, '$1');

  const places = labels.map((label): PlaceInBook => {
    const key = keyOf(label);
    const named = /\d/.test(key) || !plain(label).trim() ? undefined : inPages.find(({ title, also }) => [title, ...also].some((each) => plain(each).includes(plain(label))));
    const exact = headed(key) ?? (named && place(named));
    if (exact) return { label, ...exact, exact: true };
    return { label, ...(headed(wholeOf(key)) ?? (inPages[0] && place(inPages[0]))), exact: false };
  });

  const known = new Set([...labels.map(keyOf).flatMap((key) => [key, wholeOf(key)]), ...elsewhere.map(keyOf)]);
  // With 2A and 2B on a map, 2C may be missing there, and 4D is of another. The same goes for letters that stand before.
  const groupOf = (key: string) => (/^([a-z]+)\d/.exec(key) ?? /^(\d+)/.exec(key))?.[1];
  const groups = labels.some((label) => /^(?:\d+[a-z]|[a-z]{1,2}\d+[a-z]?)$/.test(labelKey(label).replace(/\s/g, ''))) ? new Set(labels.map((label) => groupOf(keyOf(label)))) : undefined;
  const numbers = [...new Set(inSequence.map(({ key }) => key))].filter((key) => !known.has(key) && (!groups || groups.has(groupOf(key)))).map((key) => key.toUpperCase());
  const lost = places.filter(({ exact }) => !exact).map(({ label }) => label);
  return {
    file: chosen.file,
    places,
    findings: [...(numbers.length ? [{ kind: 'not labelled', numbers } as const] : []), ...(lost.length ? [{ kind: 'not in book', labels: lost } as const] : [])],
  };
}

/** How well it goes for some pages, in numbers only, to measure it on a real book without giving anything away. Nothing if the pages or the file are not there. */
export function countHeadings(sections: readonly BookSection[], pages: BookPages, labels: readonly string[] = []) {
  const chosen = sectionsFor(sections, pages);
  if ('problem' in chosen) return undefined;
  const { inPages, lines, headings, inSequence } = findHeadings(chosen.own, pages);
  const steps = inSequence.slice(1).map((heading, i) => ({ before: inSequence[i]!, heading })).filter(({ before, heading }) => before.prefix === heading.prefix);
  const { places, findings } = linkRooms(sections, pages, labels);
  const found = places.filter(({ exact }) => exact).length;
  return {
    sections: inPages.length,
    /** Every line that begins with a number. */
    numberedLines: lines,
    /** Those taken for the heading of a room. */
    headings: headings.length,
    asTitles: headings.filter(({ isTitle }) => isTitle).length,
    /** Those that follow the number before them. */
    inSequence: steps.filter(({ before, heading }) => follows(before, heading)).length + (inSequence.length ? 1 : 0),
    /** The numbers that are left out between the first and the last. */
    missingBetween: steps.reduce((sum, { before, heading }) => sum + Math.max(0, heading.number - before.number - 1), 0),
    labels: labels.length,
    found,
    notFound: places.length - found,
    notLabelled: findings.flatMap((finding) => (finding.kind === 'not labelled' ? finding.numbers : [])).length,
  };
}
