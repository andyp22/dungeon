// Splits the text of a PDF into the sections the DM reads one at a time.
import { repairNumbers } from './numbers';
import type { Line, Mark, Pdf } from './pdf';

export interface Section {
  /** Empty for what comes before the first heading. */
  title: string;
  /** The headings it is under, outermost first. */
  above: string[];
  page: number;
  lastPage: number;
  text: string;
}

type Placed = Line & { page: number };
interface Cut {
  title: string;
  above: string[];
  start: number;
}

/** About 3,000 tokens. */
const LONGEST = 12_000;
/** The part of a page's height, at the top and at the bottom, where headers and footers are. */
const MARGIN = 0.07;

const letters = (text: string) => text.replace(/[^\p{L}]/gu, '');

/** The lines of all pages in order, without the headers, footers and page numbers. */
function body({ pages }: Pdf): Placed[] {
  const inMargin = (line: Line, height: number) => line.y < height * MARGIN || line.y > height * (1 - MARGIN);
  const key = (line: Line) => letters(line.text).toLowerCase();
  const seen = new Map<string, number>();
  for (const { height, lines } of pages)
    for (const found of new Set(lines.filter((line) => inMargin(line, height)).map(key))) seen.set(found, (seen.get(found) ?? 0) + 1);
  return pages.flatMap(({ height, lines }, i) =>
    lines.filter((line) => !inMargin(line, height) || (key(line) !== '' && seen.get(key(line))! < 3)).map((line) => ({ ...line, page: i + 1 })),
  );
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

/** The line of the bookmark's page that carries its title, or -1. */
function titleLine(lines: Placed[], { title, page }: Mark, large: number): number {
  const wanted = [title, title.replace(/^(chapter|appendix|part)\s*\w+\s*[:.\-–—]\s*/i, '').replace(/^[A-Z]?\d+[.:]\s*/, '')].map(misread).filter(Boolean);
  const carries = (text: string) => wanted.some((w) => distance(w, misread(text)) <= Math.floor(w.length * 0.2));
  const found = lines.flatMap((line, i) => {
    if (line.page !== page) return [];
    const next = lines[i + 1];
    // A title may run on to a second line.
    return carries(line.text) || (next?.page === page && carries(`${line.text} ${next.text}`)) ? [i] : [];
  });
  return found.find((i) => inCapitals(lines[i]!) || lines[i]!.size >= large) ?? found[0] ?? -1;
}

function byMarks(lines: Placed[], marks: Mark[], large: number): Cut[] {
  const cuts: Cut[] = [];
  let last = -1;
  for (const mark of marks) {
    const titled = titleLine(lines, mark, large);
    const start = titled >= 0 ? titled : lines.findIndex((line) => line.page >= mark.page);
    // Without its title, a bookmark whose page is already taken stays with the section before.
    if (start < 0 || start < last || (titled < 0 && start === last)) continue;
    cuts.push({ title: mark.title, above: mark.above, start });
    last = start;
  }
  return cuts;
}

function byHeadings(lines: Placed[], large: number): Cut[] {
  const cuts: Cut[] = [];
  lines.forEach((line, i) => {
    if (line.size < large) return;
    if (i > 0 && lines[i - 1]!.size >= large) cuts.at(-1)!.title += ` ${line.text}`;
    else cuts.push({ title: line.text, above: [], start: i });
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
  const blocks: Placed[][] = [];
  for (const line of lines) {
    if (blocks.length === 0 || inCapitals(line) || line.size >= large) blocks.push([line]);
    else blocks.at(-1)!.push(line);
  }
  const out: Placed[][] = [[]];
  const add = (some: Placed[]) => {
    const current = out.at(-1)!;
    if (current.length > 0 && length([...current, ...some]) > longest) out.push([...some]);
    else current.push(...some);
  };
  for (const block of blocks) {
    if (length(block) <= longest) add(block);
    else block.forEach((line) => add([line]));
  }
  return out;
}

export function sections(pdf: Pdf, { longest = LONGEST }: { longest?: number } = {}): Section[] {
  const lines = body(pdf);
  if (lines.length === 0) return [];
  const large = bodySize(lines) * 1.25;
  const cuts = pdf.marks.length > 0 ? byMarks(lines, pdf.marks, large) : byHeadings(lines, large);
  if (cuts[0]?.start !== 0) cuts.unshift({ title: '', above: [], start: 0 });

  return cuts.flatMap(({ title, above, start }, i) => {
    const own = lines.slice(start, cuts[i + 1]?.start);
    return parts(own, longest, large)
      .filter((part) => letters(part.map((line) => line.text).join('')).length >= 3)
      .map((part, n) => {
        const [first] = part as [Placed, ...Placed[]];
        const headed = n > 0 && (inCapitals(first) || first.size >= large);
        return {
          title: headed ? repairNumbers(first.text) : title,
          above: headed ? [...above, title] : above,
          page: first.page,
          lastPage: part.at(-1)!.page,
          text: join(part),
        };
      });
  });
}
