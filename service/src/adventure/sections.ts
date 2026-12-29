// Splits the text of a PDF into the sections the DM reads one at a time.
import { repairNumbers } from './numbers';
import type { Line, Mark, Pdf } from './pdf';

export interface Section {
  /** Empty for what comes before the first heading. */
  title: string;
  /** The headings it is under, outermost first. */
  above: string[];
  /** The titles of other bookmarks that lead here and could not be given a section of their own. */
  also: string[];
  page: number;
  lastPage: number;
  text: string;
}

type Placed = Line & { page: number };
interface Cut {
  title: string;
  above: string[];
  also: string[];
  start: number;
}

/** About 3,000 tokens. */
const LONGEST = 12_000;
/** The part of a page's height, at the top and at the bottom, where headers and footers are. */
const MARGIN = 0.07;
/** A line in a margin that comes back on this share of the pages, and on four at least, is a running header or footer. */
const RUNNING = 0.4;

const letters = (text: string) => text.replace(/[^\p{L}]/gu, '');

/** A number with nothing but dashes, bars or the like about it, as a page number is written. */
const BARE_NUMBER = /^[^\p{L}\p{N}.,;:)]*(\d{1,4})[^\p{L}\p{N}.,;:)]*$/u;

/** The lines of all pages in order, without the headers, footers and page numbers. */
function body({ pages }: Pdf): Placed[] {
  const inMargin = (line: Line, height: number) => line.y < height * MARGIN || line.y > height * (1 - MARGIN);
  const key = (line: Line) => letters(line.text).toLowerCase();
  // A header or footer stands clear of the text. A heading that begins a page has its text close under it.
  const apart = (line: Line, lines: Line[], height: number) => {
    const inwards = line.y > height / 2 ? -1 : 1;
    return !lines.some((other) => {
      const away = (other.y - line.y) * inwards;
      return away > 2 && away <= line.size * 2 && !BARE_NUMBER.test(other.text);
    });
  };

  const seen = new Map<string, number>();
  const clear = new Map<string, number>();
  const offsets = new Map<number, number>();
  const count = <K>(map: Map<K, number>, of: K) => map.set(of, (map.get(of) ?? 0) + 1);
  pages.forEach(({ height, lines }, i) => {
    const margin = lines.filter((line) => inMargin(line, height));
    for (const found of new Set(margin.map(key))) count(seen, found);
    for (const found of new Set(margin.filter((line) => apart(line, lines, height)).map(key))) count(clear, found);
    for (const line of margin) {
      const number = BARE_NUMBER.exec(line.text)?.[1];
      if (number) count(offsets, i + 1 - Number(number));
    }
  });
  // How far the printed page numbers are from the pages of the file.
  const [offset, times = 0] = [...offsets].sort((a, b) => b[1] - a[1])[0] ?? [];

  return pages.flatMap(({ height, lines }, i) => {
    const furniture = (line: Line) => {
      if (!inMargin(line, height)) return false;
      const number = BARE_NUMBER.exec(line.text)?.[1];
      if (number) return (times >= 3 && i + 1 - Number(number) === offset) || apart(line, lines, height);
      if (!/[\p{L}\p{N}]/u.test(line.text)) return true;
      const found = key(line);
      const on = seen.get(found)!;
      if (found === '' || on < 3) return false;
      // Close to the text it may be a heading that begins a few pages, unless it is on many, or mostly stands clear.
      return on >= Math.max(4, pages.length * RUNNING) || (clear.get(found) ?? 0) > on / 2 || apart(line, lines, height);
    };
    return lines.filter((line) => !furniture(line)).map((line) => ({ ...line, page: i + 1 }));
  });
}

/** As a scan may have read it: the letters it mistakes for one another are made the same. */
const misread = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/[l1i]/g, 'i')
    .replace(/0/g, 'o');

/** The changes needed to turn one into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** Set in capitals and small capitals, which a scan reads as mostly capitals. */
function inCapitals({ text }: Line): boolean {
  const found = letters(text);
  return found.length >= 3 && text.length < 60 && found.replace(/[^\p{Lu}]/gu, '').length > found.length * 0.75;
}

/** The size that most of the text is written in. */
function bodySize(lines: Line[]): number {
  const chars = new Map<number, number>();
  for (const { size, text } of lines) chars.set(size, (chars.get(size) ?? 0) + text.length);
  return [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/** "A" or "I" as a word: another word follows it, and not one such as "of", which follows a letter that marks. */
const ARTICLE = /(?<![\p{L}\p{N}])[aAI](?=\s+(?!(?:of|OF|and|AND|or|OR|to|TO)(?!\p{L}))\p{L}{2})/gu;

/** The numbers and single letters of a title, which tell one "Area 1" or "Cave B" from another. */
const marking = (text: string) =>
  text
    .replace(/['’]/g, '')
    .replace(ARTICLE, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => /^(?:\p{L}|\p{L}?\d+\p{L}?|[lIO\d]+)$/u.test(word))
    .map((word) => word.replace(/[lIi]/g, '1').replace(/[Oo]/g, '0').toUpperCase())
    .join(' ');

/** A line, or two, that may carry the title of a bookmark. */
interface Place {
  start: number;
  end: number;
  /** Lower is better: read exactly before only close, and a heading before body text. */
  rank: number;
}

const close = (wanted: string, found: string) => distance(wanted, found) <= Math.floor(wanted.length * 0.2);

/** Where the bookmark's page carries its title, the best first. */
function titlePlaces(lines: Placed[], { title, page }: Mark, large: number): Place[] {
  const wanted = [title, title.replace(/^(chapter|appendix|part)\s*\w+\s*[:.\-–—]\s*/i, '').replace(/^[A-Z]?\d+[.:]\s*/, '')].filter(misread);
  /** 0 when the text is the title, 1 when it is close to it, and otherwise nothing. */
  const carries = (text: string): number | undefined => {
    const found = misread(text);
    if (wanted.some((w) => misread(w) === found)) return 0;
    return wanted.some((w) => close(misread(w), found) && marking(w) === marking(text)) ? 1 : undefined;
  };
  const begins = (text: string) => {
    const found = misread(text);
    return found !== '' && wanted.some((w) => found.length < misread(w).length && close(misread(w).slice(0, found.length), found));
  };

  return lines
    .flatMap((line, i): Place[] => {
      if (line.page !== page) return [];
      let match = carries(line.text);
      let end = i;
      const next = lines[i + 1];
      // A title may run on to a second line.
      if (match === undefined && next?.page === page && begins(line.text) && carries(next.text) === undefined) {
        match = carries(`${line.text} ${next.text}`);
        end = i + 1;
      }
      if (match === undefined) return [];
      const headed = inCapitals(line) || line.size >= large;
      return [{ start: i, end, rank: match * 2 + (headed ? 0 : 1) }];
    })
    .sort((a, b) => a.rank - b.rank);
}

function byMarks(lines: Placed[], marks: Mark[], large: number): Cut[] {
  const cuts: Cut[] = [];
  /** The section whose title is on each line that has one. */
  const titled = new Map<number, Cut>();
  /** The section each bookmark has led to. */
  const led: (Cut | undefined)[] = [];
  const lost: number[] = [];
  const open = ({ title, above }: Mark, start: number) => {
    const cut = { title, above, also: [], start };
    cuts.push(cut);
    return cut;
  };

  marks.forEach((mark, i) => {
    const places = titlePlaces(lines, mark, large);
    const [best] = places;
    const free = places.find((place) => place.rank === best!.rank && !titled.has(place.start) && !titled.has(place.end));
    if (free) {
      const cut = open(mark, free.start);
      titled.set(free.start, cut).set(free.end, cut);
      led[i] = cut;
    } else if (best && best.rank < 2) {
      // Two bookmarks on one heading.
      led[i] = (titled.get(best.start) ?? titled.get(best.end))!;
      led[i].also.push(mark.title);
    } else lost.push(i);
  });

  // A bookmark without its title begins at the top of its page, unless that page is already begun.
  for (const i of lost) {
    const mark = marks[i]!;
    const top = lines.findIndex((line) => line.page >= mark.page);
    const holder =
      led.slice(0, i).findLast((cut) => cut && lines[cut.start]!.page === mark.page) ??
      (top < 0 ? [...cuts].sort((a, b) => a.start - b.start).at(-1) : cuts.find((cut) => cut.start === top));
    if (holder) holder.also.push(mark.title);
    led[i] = holder ?? (top < 0 ? undefined : open(mark, top));
  }
  return cuts.sort((a, b) => a.start - b.start);
}

function byHeadings(lines: Placed[], large: number): Cut[] {
  const cuts: Cut[] = [];
  lines.forEach((line, i) => {
    if (line.size < large) return;
    if (i > 0 && lines[i - 1]!.size >= large) cuts.at(-1)!.title += ` ${line.text}`;
    else cuts.push({ title: line.text, above: [], also: [], start: i });
  });
  return cuts;
}

function join(lines: Line[]): string {
  let text = '';
  lines.forEach((line, i) => {
    const before = lines[i - 1];
    const runsOn = before && (before.split || (/\p{L}-$/u.test(before.text) && /^\p{Ll}/u.test(line.text)));
    text += (i === 0 || runsOn ? '' : '\n') + line.text;
  });
  return repairNumbers(text);
}

/** The lines in parts no longer than `longest`, cut before a heading where there is one. */
function parts(lines: Placed[], longest: number, large: number): Placed[][] {
  const length = (some: Line[]) => some.reduce((sum, line) => sum + line.text.length + 1, -1);
  const heading = (line: Line) => inCapitals(line) || line.size >= large;
  // Each block is its headings and the text under them.
  const blocks: Placed[][] = [];
  for (const line of lines) {
    const current = blocks.at(-1);
    if (!current || (heading(line) && !current.every(heading))) blocks.push([line]);
    else current.push(line);
  }
  const out: Placed[][] = [[]];
  const add = (some: Placed[]) => {
    const current = out.at(-1)!;
    if (current.length > 0 && length([...current, ...some]) > longest) out.push([...some]);
    else current.push(...some);
  };
  for (const block of blocks) {
    if (length(block) <= longest) {
      add(block);
      continue;
    }
    // A block cut between lines still keeps its headings with the first line under them.
    let led = block.findIndex((line) => !heading(line)) + 1;
    if (length(block.slice(0, led)) > longest) led = 0;
    if (led > 0) add(block.slice(0, led));
    block.slice(led).forEach((line) => add([line]));
  }
  return out;
}

export function sections(pdf: Pdf, { longest = LONGEST }: { longest?: number } = {}): Section[] {
  const lines = body(pdf);
  if (lines.length === 0) return [];
  const large = bodySize(lines) * 1.25;
  const cuts = pdf.marks.length > 0 ? byMarks(lines, pdf.marks, large) : byHeadings(lines, large);
  if (cuts[0]?.start !== 0) cuts.unshift({ title: '', above: [], also: [], start: 0 });

  // A section with no words is specks a scan read as marks. Its titles go to the section after it.
  const worded: (Cut & { own: Placed[] })[] = [];
  let unplaced: string[] = [];
  cuts.forEach((cut, i) => {
    const own = lines.slice(cut.start, cuts[i + 1]?.start);
    if (letters(own.map((line) => line.text).join('')).length < 3) unplaced.push(...[cut.title, ...cut.also].filter(Boolean));
    else {
      worded.push({ ...cut, also: [...cut.also, ...unplaced], own });
      unplaced = [];
    }
  });
  worded.at(-1)?.also.push(...unplaced);

  return worded.flatMap(({ title, above, also, own }) =>
    parts(own, longest, large).map((part, n) => {
      const [first] = part as [Placed, ...Placed[]];
      const headed = n > 0 && (inCapitals(first) || first.size >= large);
      return {
        title: headed ? repairNumbers(first.text) : title,
        above: headed ? [...above, title] : above,
        also: n === 0 ? also : [],
        page: first.page,
        lastPage: part.at(-1)!.page,
        text: join(part),
      };
    }),
  );
}
