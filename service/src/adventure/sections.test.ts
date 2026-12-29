import { describe, expect, it } from 'vitest';
import type { Line, Pdf } from './pdf';
import { sections } from './sections';

const line = (text: string, y = 400, size = 10, split = false): Line => ({ text, y, size, split });
const pdf = (pages: Line[][], marks: Pdf['marks'] = []): Pdf => ({ pages: pages.map((lines) => ({ height: 800, lines })), marks });
const mark = (title: string, page: number, above: string[] = []) => ({ title, page, above });
const titles = (list: ReturnType<typeof sections>) => list.map((s) => [s.title, ...s.also]);
const brief = (list: ReturnType<typeof sections>) => list.map((s) => [s.title, s.text]);

describe('sections by bookmarks', () => {
  it('cuts at the line that carries the title, and keeps what is above it with the section before', () => {
    const found = sections(
      pdf([[line('THE GATE'), line('A gate stands.'), line('THE HALL'), line('A hall.')], [line('More hall.')]], [mark('The Gate', 1), mark('The Hall', 1, ['The Gate'])]),
    );
    expect(found).toEqual([
      { title: 'The Gate', above: [], also: [], page: 1, lastPage: 1, text: 'THE GATE\nA gate stands.' },
      { title: 'The Hall', above: ['The Gate'], also: [], page: 1, lastPage: 2, text: 'THE HALL\nA hall.\nMore hall.' },
    ]);
  });

  it('finds a title that the scan misread, and one without its chapter number', () => {
    const found = sections(pdf([[line('Before.'), line('THE 0LD MlLL'), line('Wheat.'), line('A DARK ROAD'), line('Mud.')]], [mark('The Old Mill', 1), mark('Chapter 2: A Dark Road', 1)]));
    expect(brief(found)).toEqual([
      ['', 'Before.'],
      ['The Old Mill', 'THE 0LD MlLL\nWheat.'],
      ['Chapter 2: A Dark Road', 'A DARK ROAD\nMud.'],
    ]);
  });

  it('cuts at the top of the page when the title is on no line', () => {
    const found = sections(pdf([[line('One.')], [line('Two.')]], [mark('First', 1), mark('Nowhere To Be Seen', 2)]));
    expect(brief(found)).toEqual([
      ['First', 'One.'],
      ['Nowhere To Be Seen', 'Two.'],
    ]);
  });

  it('gives each section its own text when the bookmarks are not in reading order', () => {
    const found = sections(pdf([[line('THE GATE'), line('A gate.'), line('THE HALL'), line('A hall.')]], [mark('The Hall', 1), mark('The Gate', 1)]));
    expect(brief(found)).toEqual([
      ['The Gate', 'THE GATE\nA gate.'],
      ['The Hall', 'THE HALL\nA hall.'],
    ]);
  });

  it('cuts at a heading rather than at body text that says the same', () => {
    const found = sections(pdf([[line('Go to'), line('the hall'), line('at dusk.'), line('THE HALL'), line('A hall.')]], [mark('The Hall', 1)]));
    expect(brief(found)).toEqual([
      ['', 'Go to\nthe hall\nat dusk.'],
      ['The Hall', 'THE HALL\nA hall.'],
    ]);
  });

  it('looks for a title on the page of its bookmark only', () => {
    const found = sections(pdf([[line('THE HALL'), line('Listed here.')], [line('More of the list.'), line('THE HALL'), line('A hall.')]], [mark('The Hall', 2)]));
    expect(brief(found)).toEqual([
      ['', 'THE HALL\nListed here.\nMore of the list.'],
      ['The Hall', 'THE HALL\nA hall.'],
    ]);
  });

  it('finds a title that runs over two lines', () => {
    const found = sections(pdf([[line('Before.'), line('THE VERY LONG'), line('ROAD HOME'), line('Mud.')]], [mark('The Very Long Road Home', 1)]));
    expect(brief(found)).toEqual([
      ['', 'Before.'],
      ['The Very Long Road Home', 'THE VERY LONG\nROAD HOME\nMud.'],
    ]);
  });

  it('does not take the line before a title as its first half', () => {
    const found = sections(pdf([[line('It is all'), line('ok.'), line('The Old Mill'), line('Wheat.')]], [mark('The Old Mill', 1)]));
    expect(brief(found)).toEqual([
      ['', 'It is all\nok.'],
      ['The Old Mill', 'The Old Mill\nWheat.'],
    ]);
  });

  it.each([
    ['Area 1', 'Area 2', 'AREA 1', 'AREA 2'],
    ['Cave A', 'Cave B', 'CAVE A', 'CAVE B'],
  ])('does not take the heading of %s for %s, whose own is in body letters', (first, second, heading, other) => {
    const found = sections(pdf([[line(heading), line('Wet.'), line(other.toLowerCase()), line('Dry.')]], [mark(first, 1), mark(second, 1)]));
    expect(brief(found)).toEqual([
      [first, `${heading}\nWet.`],
      [second, `${other.toLowerCase()}\nDry.`],
    ]);
  });

  it('does not take a numbered heading for another number when its own is missing', () => {
    const found = sections(pdf([[line('Before.'), line('CAVE 1'), line('Wet.')]], [mark('Cave 2', 1)]));
    expect(brief(found)).toEqual([['Cave 2', 'Before.\nCAVE 1\nWet.']]);
  });

  it('takes a title read exactly over one that is only close', () => {
    const found = sections(pdf([[line('SOUTH TOWER'), line('Warm.'), line('north tower'), line('Cold.')]], [mark('North Tower', 1)]));
    expect(brief(found)).toEqual([
      ['', 'SOUTH TOWER\nWarm.'],
      ['North Tower', 'north tower\nCold.'],
    ]);
  });

  it.each([
    ['A Dark Cavern', 'DARK CAVERN'],
    ['The Lair of a Beast', 'THE LAIR OF BEAST'],
    ['Dark Cavern', 'A DARK CAVERN'],
    ['I Am the Gate', 'AM THE GATE'],
  ])('does not take an article or "I" for what tells one title from another: %s', (title, heading) => {
    const found = sections(pdf([[line('Before.'), line(heading), line('Stone.')]], [mark(title, 1)]));
    expect(brief(found)).toEqual([
      ['', 'Before.'],
      [title, `${heading}\nStone.`],
    ]);
  });

  it.each([
    ['Area A', 'AREA B'],
    ['Area I', 'AREA'],
    ['Cave A - The Pit', 'CAVE B - THE PIT'],
  ])('still tells %s from %s by its letter', (title, heading) => {
    const found = sections(pdf([[line('Before.'), line(heading), line('Stone.')]], [mark(title, 1)]));
    expect(brief(found)).toEqual([[title, `Before.\n${heading}\nStone.`]]);
  });

  it('gives two bookmarks of the same name a line each', () => {
    const found = sections(pdf([[line('TREASURE'), line('Gold.'), line('TREASURE'), line('Silver.')]], [mark('Treasure', 1), mark('Treasure', 1)]));
    expect(brief(found)).toEqual([
      ['Treasure', 'TREASURE\nGold.'],
      ['Treasure', 'TREASURE\nSilver.'],
    ]);
  });

  it('keeps both titles of two bookmarks on one heading', () => {
    const found = sections(pdf([[line('THE GATE'), line('A gate.')]], [mark('Chapter 1: The Gate', 1), mark('The Gate', 1)]));
    expect(titles(found)).toEqual([['Chapter 1: The Gate', 'The Gate']]);
  });

  it('keeps the title of a bookmark that is on no line of a page already begun', () => {
    const found = sections(pdf([[line('THE GATE'), line('A gate.')]], [mark('The Gate', 1), mark('Nowhere To Be Seen', 1)]));
    expect(titles(found)).toEqual([['The Gate', 'Nowhere To Be Seen']]);
    expect(found[0]!.text).toBe('THE GATE\nA gate.');
  });

  it('does not cut at the top of the page for a lost title that follows one found lower down', () => {
    const found = sections(pdf([[line('Before.'), line('THE GATE'), line('A gate.')]], [mark('The Gate', 1), mark('Nowhere To Be Seen', 1)]));
    expect(titles(found)).toEqual([[''], ['The Gate', 'Nowhere To Be Seen']]);
    expect(found[0]!.text).toBe('Before.');
  });

  it('keeps every bookmark above a section, and above its parts', () => {
    const found = sections(pdf([[line('THE KEEP'), line('a'.repeat(30)), line('CELLAR'), line('b'.repeat(30))]], [mark('The Keep', 1, ['Part', 'Floor'])]), { longest: 50 });
    expect(found.map((s) => s.above)).toEqual([
      ['Part', 'Floor'],
      ['Part', 'Floor', 'The Keep'],
    ]);
  });

  it('puts right the numbers in the title of a part', () => {
    const found = sections(pdf([[line('THE KEEP'), line('a'.repeat(30)), line('ROOM l5'), line('b'.repeat(30))]], [mark('The Keep', 1)]), { longest: 50 });
    expect(found.map((s) => s.title)).toEqual(['The Keep', 'ROOM 15']);
  });

  it.each([
    ['ABCDEFGhij', false],
    ['ABCDEFGHij', true],
  ])('reads %s as a heading in capitals: %s', (text, heading) => {
    const found = sections(pdf([[line('a'.repeat(30)), line(text), line('b'.repeat(30))]], [mark('Long', 1)]), { longest: 45 });
    expect(found.map((s) => s.title).includes(text)).toBe(heading);
  });

  it('keeps the numbers of a long section that fall into a part of their own', () => {
    const found = sections(pdf([[line('THE TABLE'), line('a'.repeat(30)), line('10 11 12 13 14 15 16 17 18 19 20')]], [mark('The Table', 1)]), { longest: 45 });
    expect(found.map((s) => s.text).join('\n')).toContain('19 20');
  });

  it('leaves no heading at the end of a part, without its text', () => {
    const found = sections(pdf([[line('a'.repeat(30)), line('CELLAR'), line('b'.repeat(20)), line('c'.repeat(20))]], [mark('The Keep', 1)]), { longest: 40 });
    expect(found.map((s) => s.text)).toEqual(['a'.repeat(30), `CELLAR\n${'b'.repeat(20)}`, 'c'.repeat(20)]);
  });

  it('keeps a heading with the heading under it and its text', () => {
    const found = sections(pdf([[line('a'.repeat(30)), line('CAVES'), line('CELLAR'), line('b'.repeat(30))]], [mark('The Keep', 1)]), { longest: 45 });
    expect(found.map((s) => s.text)).toEqual(['a'.repeat(30), `CAVES\nCELLAR\n${'b'.repeat(30)}`]);
  });

  it('cuts a long section again at headings in capitals', () => {
    const found = sections(pdf([[line('THE KEEP'), line('a'.repeat(30)), line('CELLAR'), line('b'.repeat(30)), line('ROOF'), line('c'.repeat(30))]], [mark('The Keep', 1)]), { longest: 50 });
    expect(found.map((s) => [s.title, s.above])).toEqual([
      ['The Keep', []],
      ['CELLAR', ['The Keep']],
      ['ROOF', ['The Keep']],
    ]);
  });

  it('cuts a long section between lines when it has no heading', () => {
    const found = sections(pdf([[line('a'.repeat(30)), line('b'.repeat(30)), line('c'.repeat(30))]], [mark('Long', 1)]), { longest: 70 });
    expect(found.map((s) => [s.title, s.text.length])).toEqual([
      ['Long', 61],
      ['Long', 30],
    ]);
  });
});

describe('sections by headings, for a PDF without bookmarks', () => {
  it('cuts at lines larger than the body text', () => {
    const found = sections(pdf([[line('An introduction to it all.'), line('Arriving', 500, 16), line('You arrive at the gate of the town.'), line('Leaving', 300, 16), line('You leave the town behind you.')]]));
    expect(brief(found)).toEqual([
      ['', 'An introduction to it all.'],
      ['Arriving', 'Arriving\nYou arrive at the gate of the town.'],
      ['Leaving', 'Leaving\nYou leave the town behind you.'],
    ]);
  });

  it('takes a heading of two lines as one', () => {
    const found = sections(pdf([[line('A Very Long', 500, 16), line('Heading', 480, 16), line('Body text that is much longer than the heading is.')]]));
    expect(found.map((s) => s.title)).toEqual(['A Very Long Heading']);
  });
});

describe('the text of a section', () => {
  it('joins a word split over two lines, and keeps the hyphen of a compound', () => {
    const [only] = sections(pdf([[line('town speak', 400, 10, true), line('ers on wind-'), line('blasted hills')]]));
    expect(only!.text).toBe('town speakers on wind-blasted hills');
  });

  it('leaves out headers, footers and page numbers that come back on page after page', () => {
    const page = (n: number) => [line(`CHAPTER 3 I THE ROAD ${n}`, 30), line(`Body of page ${'x'.repeat(n)}.`), line(String(n), 770)];
    const [only] = sections(pdf([page(1), page(2), page(3)]));
    expect(only!.text).toBe('Body of page x.\nBody of page xx.\nBody of page xxx.');
  });

  it('keeps a line before a capital apart, though it ends in a hyphen', () => {
    const [only] = sections(pdf([[line('the north-'), line('South road')]]));
    expect(only!.text).toBe('the north-\nSouth road');
  });

  it('keeps a line that comes back on two pages only', () => {
    const page = (n: number) => [line('THE ROAD', 30), line(`Body of page ${'x'.repeat(n)}.`)];
    const [only] = sections(pdf([page(1), page(2)]));
    expect(only!.text).toBe('THE ROAD\nBody of page x.\nTHE ROAD\nBody of page xx.');
  });

  it('keeps a heading that begins page after page, close over its text', () => {
    const page = (n: number) => [line('Actions', 770), line(`Body of page ${'x'.repeat(n)}.`, 757)];
    const [only] = sections(pdf([page(1), page(2), page(3)]));
    expect(only!.text).toBe('Actions\nBody of page x.\nActions\nBody of page xx.\nActions\nBody of page xxx.');
  });

  it.each([
    ['header', 760, 742],
    ['footer', 40, 58],
  ])('leaves out a running %s that is close to the text, on page after page', (_where, at, text) => {
    const page = (n: number) => [line('THE BOOK TITLE', at), line(`Body of page ${'x'.repeat(n)}.`, text)];
    const [only] = sections(pdf([1, 2, 3, 4].map(page)));
    expect(only!.text).toBe('Body of page x.\nBody of page xx.\nBody of page xxx.\nBody of page xxxx.');
  });

  it('leaves out a running header that is close to the text on every other page', () => {
    const page = (n: number) => [...(n % 2 ? [line('THE BOOK TITLE', 760)] : []), line(`Body of page ${'x'.repeat(n)}.`, 742)];
    const [only] = sections(pdf([1, 2, 3, 4, 5, 6, 7, 8].map(page)));
    expect(only!.text).not.toContain('TITLE');
  });

  it('keeps a heading that begins a few pages of many', () => {
    const page = (n: number) => [...(n <= 4 ? [line('Actions', 770)] : []), line(`Body of page ${'x'.repeat(n)}.`, 757)];
    const [only] = sections(pdf(Array.from({ length: 12 }, (_, i) => page(i + 1))));
    expect(only!.text.match(/Actions/g)).toHaveLength(4);
  });

  it('leaves out a footer that the text reaches on one page, though it stands clear on the others', () => {
    const page = (n: number) => [...(n <= 4 ? [line('The Road', 30)] : []), line(`Body of page ${'x'.repeat(n)}.`, n === 1 ? 45 : 300)];
    const [only] = sections(pdf(Array.from({ length: 12 }, (_, i) => page(i + 1))));
    expect(only!.text).not.toContain('Road');
  });

  it('keeps a number at the foot of a page that is not its page number', () => {
    const [first] = sections(pdf([[line('It costs', 62), line('250.', 50)], [line('It weighs', 62), line('300', 50)]]));
    expect(first!.text).toBe('It costs\n250.\nIt weighs\n300');
  });

  it('leaves out page numbers that stand close under the text', () => {
    const page = (n: number) => [line(`Body of page ${'x'.repeat(n)}.`, 62), line(`- ${n + 4} -`, 50)];
    const [only] = sections(pdf([page(1), page(2), page(3)]));
    expect(only!.text).toBe('Body of page x.\nBody of page xx.\nBody of page xxx.');
  });

  it('puts right misread numbers', () => {
    const [only] = sections(pdf([[line('Take ld4 coins.')]]));
    expect(only!.text).toBe('Take 1d4 coins.');
  });

  it('leaves out a section with no words, such as the specks a scan reads as marks', () => {
    const found = sections(pdf([[line('. ~')], [line('THE GATE'), line('A gate stands.')]], [mark('The Gate', 2)]));
    expect(brief(found)).toEqual([['The Gate', 'THE GATE\nA gate stands.']]);
  });

  it('keeps the title of a bookmark over a page of specks', () => {
    const found = sections(pdf([[line('. ~')], [line('THE GATE'), line('A gate stands.')]], [mark('A Picture', 1), mark('The Gate', 2)]));
    expect(titles(found)).toEqual([['The Gate', 'A Picture']]);
  });

  it('gives nothing for a PDF with no text', () => {
    expect(sections(pdf([[], []]))).toEqual([]);
  });
});
