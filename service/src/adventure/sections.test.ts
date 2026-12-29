import { describe, expect, it } from 'vitest';
import type { Line, Pdf } from './pdf';
import { sections } from './sections';

const line = (text: string, y = 400, size = 10, split = false): Line => ({ text, y, size, split });
const pdf = (pages: Line[][], marks: Pdf['marks'] = []): Pdf => ({ pages: pages.map((lines) => ({ height: 800, lines })), marks });
const mark = (title: string, page: number, above: string[] = []) => ({ title, page, above });
const brief = (list: ReturnType<typeof sections>) => list.map((s) => [s.title, s.text]);

describe('sections by bookmarks', () => {
  it('cuts at the line that carries the title, and keeps what is above it with the section before', () => {
    const found = sections(
      pdf([[line('THE GATE'), line('A gate stands.'), line('THE HALL'), line('A hall.')], [line('More hall.')]], [mark('The Gate', 1), mark('The Hall', 1, ['The Gate'])]),
    );
    expect(found).toEqual([
      { title: 'The Gate', above: [], page: 1, lastPage: 1, text: 'THE GATE\nA gate stands.' },
      { title: 'The Hall', above: ['The Gate'], page: 1, lastPage: 2, text: 'THE HALL\nA hall.\nMore hall.' },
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

  it('puts right misread numbers', () => {
    const [only] = sections(pdf([[line('Take ld4 coins.')]]));
    expect(only!.text).toBe('Take 1d4 coins.');
  });

  it('leaves out a section with no words, such as the specks a scan reads as marks', () => {
    const found = sections(pdf([[line('. ~')], [line('THE GATE'), line('A gate stands.')]], [mark('The Gate', 2)]));
    expect(brief(found)).toEqual([['The Gate', 'THE GATE\nA gate stands.']]);
  });

  it('gives nothing for a PDF with no text', () => {
    expect(sections(pdf([[], []]))).toEqual([]);
  });
});
