// How the DM finds and reads the sections of an imported adventure. All of it is secret.
import { LIMITS, clip, pagesOf } from '@dungeon/shared';
import { Refused } from '../dm/tool';
import type { AdventureFile } from './folder';
import type { Section } from './sections';

/** A section as it is kept, with the file it is from. */
export interface BookSection extends Section {
  /** SHA-256 of the file. */
  file: string;
  role: AdventureFile['role'];
  /** Its place in the file, counted from 1. */
  number: number;
}

/** The most sections of other documents that are attached to one of the book. */
export const GUIDANCE = 8;
/** As many book sections of one title, and it says nothing of which part is meant. */
const COMMON = 3;
const TITLE = 200;
const HEADINGS = 400;
/** Enough of a hash to tell the files of one adventure apart. */
const FILE = 12;

/**
 * The file and the place in it, which stay the same when the adventure is imported again. A row of
 * the database does not.
 */
const refOf = ({ file, number }: BookSection) => `${file.slice(0, FILE)}:${number}`;

const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\p{M}'’]/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const described = (section: BookSection) => {
  const under = section.above.filter(Boolean).join(' > ');
  const also = section.also.filter(Boolean).join('; ');
  return {
    section: refOf(section),
    title: clip(section.title || '(before the first heading)', TITLE),
    ...(under && { under: clip(under, HEADINGS) }),
    ...(also && { also: clip(also, HEADINGS) }),
    from: section.role === 'book' ? 'book' : 'other',
  };
};
const bookPages = ({ page, lastPage }: BookSection) => (page === lastPage ? `${page}` : `${page}-${lastPage}`);

/** The words around the first place in the text that has `word`. */
function around(text: string, word: string): string {
  const tokens = text.split(/\s+/);
  const at = tokens.findIndex((token) => plain(token).includes(word));
  return clip(tokens.slice(Math.max(0, at - 8), at + 20).join(' '), TITLE);
}

/** How well a section matches, the lower the better, or nothing if some word is not in it. */
function score(section: BookSection, query: string, words: string[]): number | undefined {
  const names = [section.title, ...section.also].map(plain);
  if (names.includes(query)) return 0;
  if (names.some((name) => name.startsWith(query))) return 1;
  let hay = '';
  return [names.join(' '), section.above.map(plain).join(' '), plain(section.text)]
    .map((more, i) => ((hay += ` ${more}`), words.every((word) => hay.includes(word)) ? i + 2 : undefined))
    .find((found) => found !== undefined);
}

/** Finds sections by words of their titles and their text. An empty query lists them all, in their order. */
export function searchBook(sections: readonly BookSection[], query: string, page: number) {
  const wanted = plain(query);
  const words = wanted.split(' ').filter(Boolean);
  const found = sections.flatMap((section) => {
    const rank = words.length ? score(section, wanted, words) : 0;
    return rank === undefined ? [] : [{ section, rank }];
  });
  // Those alike stay in their order, and the book comes before the rest.
  if (words.length) found.sort((a, b) => a.rank - b.rank || Number(a.section.role !== 'book') - Number(b.section.role !== 'book'));
  return {
    hits: found.slice((page - 1) * LIMITS.hits, page * LIMITS.hits).map(({ section, rank }) => ({
      ...described(section),
      bookPages: bookPages(section),
      // Not every word need be in the text: the others are in the titles.
      ...(rank === 4 && { found: around(section.text, words.find((word) => plain(section.text).includes(word))!) }),
    })),
    total: found.length,
    pages: Math.max(1, Math.ceil(found.length / LIMITS.hits)),
  };
}

const NUMBERED = /^\s*(chapter|appendix|part)\s+(\d+|[ivxl]+|[a-z])\b\s*[:.\-–—]?\s*(.*)$/i;

/** What a title may be called by: in full, and for "Chapter 2: Name" also by number and by name. */
const keys = (titles: string[]) =>
  titles.flatMap((title) => {
    const [, kind, number, name] = NUMBERED.exec(title) ?? [];
    return [title, ...(kind ? [`${kind} ${number}`, name!] : [])].map((key) => plain(key).replace(/^the /, '')).filter(Boolean);
  });

/** A title of two words or more, or a long one, is meant even inside another: "Running the Old Keep". */
const names = (heading: string, key: string) => heading === key || ((key.includes(' ') || key.length >= 8) && ` ${heading} `.includes(` ${key} `));
const about = (headings: string[], wanted: string[]) => wanted.some((key) => headings.some((heading) => names(heading, key)));

/** The parts of a long section that was split share their title and headings, and are one place. */
const placeOf = ({ file, above, title }: BookSection) => JSON.stringify([file, above, title]);

/** A section under one of these in its file: a part cut before a heading, or a subsection. */
const within = (inner: BookSection, outer: BookSection) =>
  inner.file === outer.file && [...outer.above, outer.title].every((title, i) => inner.above[i] === title);

/**
 * The sections of the other documents that are about a section of the book, by their titles and the
 * headings they are under: first those about the section itself, then those about what it is in.
 * Each is given by where it begins: what follows it is read from there.
 */
function guidanceFor(sections: readonly BookSection[], of: BookSection) {
  const places = new Map<string, Set<string>>();
  for (const section of sections.filter(({ role }) => role === 'book')) {
    for (const key of keys([section.title, ...section.also])) {
      // A long section that was split is one place, however many parts it has.
      places.set(key, (places.get(key) ?? new Set()).add(placeOf(section)));
    }
  }
  const telling = (titles: string[]) => keys(titles).filter((key) => (places.get(key)?.size ?? 0) < COMMON);
  const own = telling([of.title, ...of.also]);
  const outer = telling(of.above);

  const begun = new Set<string>();
  const matches = sections
    .filter(({ role }) => role !== 'book')
    .flatMap((section) => {
      const titles = keys([section.title, ...section.also]);
      const rank = about(titles, own) ? 0 : about(titles, outer) ? 1 : about(keys(section.above), [...own, ...outer]) ? 2 : undefined;
      const place = placeOf(section);
      if (rank === undefined || begun.has(place)) return [];
      begun.add(place);
      return [{ section, rank }];
    });
  // What matches only by a heading it is under adds nothing to the section of that heading.
  const found = matches
    .filter(({ section, rank }) => rank < 2 || !matches.some((other) => within(section, other.section)))
    .sort((a, b) => a.rank - b.rank);
  const more = found.length - GUIDANCE;
  return {
    ...(found.length && { guidance: found.slice(0, GUIDANCE).map(({ section }) => described(section)) }),
    ...(more > 0 && { moreGuidance: more }),
  };
}

/** One section, a page at a time, by the ref that `searchBook` or an earlier read gave. */
export function readBook(sections: readonly BookSection[], ref: string, page: number) {
  const section = sections.find((candidate) => refOf(candidate) === ref);
  if (!section) throw new Refused('There is no such section. Find it with search_adventure.');
  const texts = pagesOf(section.text, LIMITS.pageText);
  const text = texts[page - 1];
  if (text === undefined) throw new Refused(`That section has ${texts.length} ${texts.length === 1 ? 'page' : 'pages'}.`);
  const beside = (step: number) => sections.find(({ file, number }) => file === section.file && number === section.number + step);
  const previous = beside(-1);
  const next = beside(1);
  return {
    ...described(section),
    bookPages: bookPages(section),
    ...(previous && { previous: refOf(previous) }),
    ...(next && { next: refOf(next) }),
    text,
    page,
    pages: texts.length,
    ...(section.role === 'book' && page === 1 && guidanceFor(sections, section)),
  };
}
