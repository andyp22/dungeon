import { LIMITS } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { Refused } from '../dm/tool';
import { type BookSection, GUIDANCE, readBook, searchBook } from './reading';

const BOOK = `b00c${'0'.repeat(60)}`;
const GUIDE = `91de${'0'.repeat(60)}`;

const section = (number: number, title: string, more: Partial<BookSection> = {}): BookSection => ({
  file: BOOK, role: 'book', number, title, above: [], also: [], page: number, lastPage: number, text: `Words of part ${number}.`, ...more,
});
const guide = (number: number, title: string, more: Partial<BookSection> = {}) => section(number, title, { file: GUIDE, role: 'document', ...more });

const ref = (number: number, file = BOOK) => `${file.slice(0, 12)}:${number}`;
const found = (sections: BookSection[], query: string, page = 1) => searchBook(sections, query, page).hits.map(({ section: at }) => at);

describe('searchBook', () => {
  it('hands out refs of the file and the place in it, with the titles above', () => {
    const { hits, total, pages } = searchBook([section(3, 'Gate', { above: ['Keep', 'Yard'], page: 7, lastPage: 8 })], 'gate', 1);
    expect({ total, pages }).toEqual({ total: 1, pages: 1 });
    expect(hits).toEqual([{ section: ref(3), title: 'Gate', under: 'Keep > Yard', from: 'book', bookPages: '7-8' }]);
  });

  it('finds a section by every word, in the other titles too', () => {
    const sections = [section(1, 'The Old Gate'), section(2, 'Cellar', { also: ['Wine Store'] }), section(3, 'Attic')];
    expect(found(sections, 'GATE old')).toEqual([ref(1)]);
    expect(found(sections, 'wine store')).toEqual([ref(2)]);
    expect(found(sections, 'gate store')).toEqual([]);
  });

  it('does not care about apostrophes, accents or hyphens', () => {
    const sections = [section(1, 'The Miller’s Well-Head'), section(2, 'Café')];
    expect(found(sections, "millers well head")).toEqual([ref(1)]);
    expect(found(sections, 'cafe')).toEqual([ref(2)]);
  });

  it('puts titles before headings above, and those before the text, with the words it was found in', () => {
    const sections = [
      section(1, 'Yard', { text: `${'filler '.repeat(50)}the lantern hangs here ${'filler '.repeat(50)}` }),
      section(2, 'Shed', { above: ['Lantern Row'] }),
      section(3, 'A Broken Lantern'),
      section(4, 'Lantern Room'),
      section(5, 'Store', { also: ['Lantern'] }),
    ];
    expect(found(sections, 'lantern')).toEqual([ref(5), ref(4), ref(3), ref(2), ref(1)]);
    const last = searchBook(sections, 'lantern', 1).hits.at(-1)!;
    expect(last.found).toContain('the lantern hangs here');
    expect(last.found!.length).toBeLessThanOrEqual(200);
  });

  it('takes the words it was found in from one that the text has', () => {
    const [hit] = searchBook([section(1, 'Yard', { text: `${'filler '.repeat(50)}the lantern hangs here` })], 'yard lantern', 1).hits;
    expect(hit!.found).toContain('the lantern hangs here');
  });

  it('shows the other titles of a section, kept short, in hits and in what is read', () => {
    const sections = [section(1, 'Cellar', { also: ['Wine Store', '', 'Cool Room'] }), section(2, 'Attic', { also: ['z'.repeat(5_000)] })];
    const [cellar, attic] = searchBook(sections, '', 1).hits;
    expect(cellar!.also).toBe('Wine Store; Cool Room');
    expect(attic!.also!.length).toBeLessThanOrEqual(400);
    expect(readBook(sections, ref(1), 1).also).toBe('Wine Store; Cool Room');
  });

  it('puts the book before the rest among matches alike', () => {
    expect(found([guide(1, 'Gate'), section(1, 'Gate')], 'gate')).toEqual([ref(1), ref(1, GUIDE)]);
  });

  it('lists everything for an empty query, a page at a time', () => {
    const sections = Array.from({ length: LIMITS.hits + 2 }, (_, i) => section(i + 1, `Part ${i + 1}`));
    expect(searchBook(sections, ' ', 1)).toMatchObject({ total: LIMITS.hits + 2, pages: 2 });
    expect(found(sections, '', 1)).toHaveLength(LIMITS.hits);
    expect(found(sections, '', 2)).toEqual([ref(LIMITS.hits + 1), ref(LIMITS.hits + 2)]);
  });

  it('keeps long titles short, and names what comes before the first heading', () => {
    const [long, none] = searchBook([section(1, 'x'.repeat(5_000), { above: ['y'.repeat(5_000)] }), section(2, '')], '', 1).hits;
    expect(long!.title.length).toBeLessThanOrEqual(200);
    expect(long!.under!.length).toBeLessThanOrEqual(400);
    expect(none!.title).toBe('(before the first heading)');
  });
});

describe('readBook', () => {
  it('gives a section with the ones before and after it in its file', () => {
    const sections = [section(1, 'One'), section(2, 'Two', { above: ['Keep'] }), section(3, 'Three'), guide(4, 'Other')];
    expect(readBook(sections, ref(2), 1)).toEqual({
      section: ref(2), title: 'Two', under: 'Keep', from: 'book', bookPages: '2', previous: ref(1), next: ref(3), text: 'Words of part 2.', page: 1, pages: 1,
    });
    expect(readBook(sections, ref(3), 1)).not.toHaveProperty('next');
  });

  it('cuts a long text into pages', () => {
    const text = 'word '.repeat(LIMITS.pageText / 4).trim();
    const sections = [section(1, 'Long', { text })];
    const first = readBook(sections, ref(1), 1);
    const second = readBook(sections, ref(1), 2);
    expect(first.pages).toBe(2);
    expect(first.text.length).toBeLessThanOrEqual(LIMITS.pageText);
    expect(first.text + second.text).toBe(text);
  });

  it.each([
    ['a section that is not there', ref(9), 1, /search_adventure/],
    ['a file that is not there', ref(1, 'f'.repeat(64)), 1, /search_adventure/],
    ['nothing like a section', 'Compendium.a.b', 1, /search_adventure/],
    ['only part of the file in the ref', 'b0:1', 1, /search_adventure/],
    ['a page past the end', ref(1), 2, /has 1 page/],
  ])('refuses %s', (_case, at, page, why) => {
    const read = () => readBook([section(1, 'One')], at, page);
    expect(read).toThrow(Refused);
    expect(read).toThrow(why);
  });

  describe('attaches what the other documents say', () => {
    const guidanceOf = (sections: BookSection[], number: number) => readBook(sections, ref(number), 1).guidance?.map(({ section: at }) => at) ?? [];

    it('about the section itself, by its title, before what is about its chapter', () => {
      const sections = [
        section(1, 'The Sunken Keep', { above: ['Chapter 2: Under Water'] }),
        guide(1, 'Under Water'),
        guide(2, 'Running the Sunken Keep'),
        guide(3, 'Something Else'),
      ];
      expect(guidanceOf(sections, 1)).toEqual([ref(2, GUIDE), ref(1, GUIDE)]);
    });

    it('by the number of the chapter, and to what stands under its headings', () => {
      const sections = [section(1, 'Stairs', { above: ['Chapter 2: Under Water'] }), guide(1, 'Advice', { above: ['Chapter 2'] }), guide(2, 'Advice', { above: ['Chapter 12'] })];
      expect(guidanceOf(sections, 1)).toEqual([ref(1, GUIDE)]);
    });

    it('not by a title that many parts of the book have', () => {
      const sections = [
        ...[1, 2, 3].map((n) => section(n, 'Treasure', { above: [`Hall ${n}`] })),
        guide(1, 'Treasure'),
      ];
      expect(guidanceOf(sections, 1)).toEqual([]);
    });

    it('not by a short word inside another title', () => {
      expect(guidanceOf([section(1, 'Inn'), guide(1, 'Beginning'), guide(2, 'The Inn at Night'), guide(3, 'The Inn')], 1)).toEqual([ref(3, GUIDE)]);
    });

    const many = (count: number) => Array.from({ length: count }, (_, i) => guide(i + 1, 'Sunken Keep', { above: [`Part ${i}`] }));

    it('not to the other documents themselves, and no more than a few, saying how many more there are', () => {
      const sections = [section(1, 'The Sunken Keep'), ...many(GUIDANCE + 3)];
      expect(guidanceOf(sections, 1)).toHaveLength(GUIDANCE);
      expect(readBook(sections, ref(1), 1).moreGuidance).toBe(3);
      expect(readBook([section(1, 'The Sunken Keep'), ...many(GUIDANCE)], ref(1), 1)).not.toHaveProperty('moreGuidance');
      expect(readBook(sections, ref(1, GUIDE), 1)).not.toHaveProperty('guidance');
    });

    it('once for a long section that was split, by its first part', () => {
      const sections = [
        section(1, 'The Sunken Keep'),
        guide(1, 'Sunken Keep'),
        guide(2, 'Sunken Keep'),
        // A part that was cut before a heading is named by it, under the title of the whole.
        guide(3, 'Doors', { above: ['Sunken Keep'] }),
        guide(4, 'Locks', { above: ['Sunken Keep', 'Doors'] }),
        guide(5, 'Sunken Keep'),
        guide(6, 'Running the Sunken Keep'),
      ];
      expect(guidanceOf(sections, 1)).toEqual([ref(1, GUIDE), ref(6, GUIDE)]);
      expect(readBook(sections, ref(1), 1)).not.toHaveProperty('moreGuidance');
    });

    it('by another title of the section too', () => {
      expect(guidanceOf([section(1, 'Cellar', { also: ['The Wine Store'] }), guide(1, 'Wine Store')], 1)).toEqual([ref(1, GUIDE)]);
    });

    it('with the first page only', () => {
      const sections = [section(1, 'The Sunken Keep', { text: 'word '.repeat(LIMITS.pageText / 4) }), ...many(GUIDANCE + 1)];
      expect(readBook(sections, ref(1), 1)).toHaveProperty('guidance');
      const second = readBook(sections, ref(1), 2);
      expect(second).not.toHaveProperty('guidance');
      expect(second).not.toHaveProperty('moreGuidance');
    });
  });
});
