import { LIMITS } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { type BookSection, readBook } from '../adventure/reading';
import { countHeadings, filesOf, linkRooms } from './book-link';

const BOOK = `b00c${'0'.repeat(60)}`;
const OTHER = `91de${'0'.repeat(60)}`;
const ref = (number: number, file = BOOK) => `${file.slice(0, 12)}:${number}`;
const section = (number: number, text: string, more: Partial<BookSection> = {}): BookSection => ({
  file: BOOK, role: 'book', number, title: `Part ${number}`, above: [], also: [], page: number, lastPage: number, text, ...more,
});
const WORDS = 'The floor is swept and the shelves are bare, but for a jar of nails. Nobody has been here since the thaw, and the dust lies thick on the sill.';
/** Paragraphs, each with some lines of text. */
const told = (...headings: string[]) => headings.map((heading) => `${heading}\n${WORDS}`).join('\n');
const link = (sections: BookSection[], labels: string[], pages = { from: 1, to: 9 }) => linkRooms(sections, pages, labels, { pages: 9 });
const at = (sections: BookSection[], labels: string[], pages?: { from: number; to: number }) => Object.fromEntries(link(sections, labels, pages).places.map(({ label, section: where, page }) => [label, where && `${where.split(':')[1]}/${page}`]));

describe('the place of a room in the book', () => {
  it('is the section and the page of it with its numbered paragraph, as they are read', () => {
    const long = told('1. Mill Yard', '2. Grain Store', ...Array.from({ length: 80 }, (_, i) => `Filler ${i}`), '3. Wheel House', '4. Loft');
    const sections = [section(1, 'Before it all.'), section(2, long, { lastPage: 4 }), section(5, told('5. Cold Cellar'))];
    const { places, findings, file } = link(sections, ['1', '3', '5']);
    expect(file).toBe(BOOK);
    expect(places.map(({ label, exact }) => [label, exact])).toEqual([['1', true], ['3', true], ['5', true]]);
    expect(places[1]!.page).toBeGreaterThan(1);
    for (const [i, name] of ['1. Mill Yard', '3. Wheel House', '5. Cold Cellar'].entries()) expect(readBook(sections, places[i]!.section!, places[i]!.page!).text).toContain(name);
    expect(long.length).toBeGreaterThan(LIMITS.pageText);
    expect(findings).toEqual([{ kind: 'not labelled', numbers: ['2', '4'] }]);
  });

  it('is found with letters, odd marks before it, in capitals and with its text behind it', () => {
    const text = [`· 1. The Gate. ${WORDS}`, `~* 2: Yard\n${WORDS}`, `12A. OLD WELL\n${WORDS}`, `a3. Attic of Glass\n${WORDS}`, `14 GREAT HALL\n${WORDS}`, `Area 15. Stair\n${WORDS}`].join('\n');
    expect(at([section(1, text)], ['1.', '2', '12a', 'A3', '14', '15'])).toEqual({ '1.': '1/1', 2: '1/1', '12a': '1/1', A3: '1/1', 14: '1/1', 15: '1/1' });
  });

  it('is found where it is the title of a section, and there at its beginning though the section was cut', () => {
    const more = { title: '7. Bell Tower', page: 3, lastPage: 3 };
    const sections = [section(1, told('6. Porch')), section(2, WORDS, more), section(3, WORDS, more), section(4, WORDS, { title: 'Vestry', also: ['8. Vestry'] })];
    expect(at(sections, ['6', '7', '8'])).toEqual({ 6: '1/1', 7: '2/1', 8: '4/1' });
  });

  it('is not a row of a table, a step of a list, a die, a date or a sum', () => {
    const text = `Roll a die:\n1. Goblin\n2. Wolf\n3. Giant Rat\n4. Nothing\n${WORDS}\n1. Lift the lid with both hands and look below it before you go on.\n2. Climb down into the dark while the others hold the rope for you.\n` +
      `3. March 1490\n12 Copper Rings\n1,000 gold\n2d6 Rats\n12-15 Bandits\n+1 SWORD\n${WORDS}`;
    const { places, findings } = link([section(1, text)], ['1', '2', '3', '4', '12']);
    expect(places.every(({ exact, section: where, page }) => !exact && where === ref(1) && page === 1)).toBe(true);
    expect(findings).toEqual([{ kind: 'not in book', labels: ['1', '2', '3', '4', '12'] }]);
  });

  it('is that whose neighbours run in sequence, where a number is there twice', () => {
    const sections = [
      section(1, told('Before', '3. Look Around', 'More')),
      section(2, told('1. Porch', '2. Hall')),
      section(3, told('3. Pantry', '4. Scullery')),
      section(4, told('2. Second Night', 'And so on')),
    ];
    expect(at(sections, ['1', '2', '3', '4'])).toEqual({ 1: '2/1', 2: '2/1', 3: '3/1', 4: '3/1' });
  });

  it('is found under a heading in small letters only in such a sequence', () => {
    expect(at([section(1, 'Nothing.'), section(2, told('1. Porch', '2. Room of the dead kings', '3. Hall'))], ['2'])).toEqual({ 2: '2/1' });
    expect(link([section(1, 'Nothing.'), section(2, told('2. Room of the dead kings'))], ['2']).places).toEqual([{ label: '2', section: ref(1), page: 1, exact: false }]);
  });

  it('is found for short rooms too, whose paragraphs are as close as the rows of a table', () => {
    const text = `${told('1. Porch', '2. Hall')}\n3. Closet. Empty.\n4. Closet. Empty.\n5. Closet. Empty.\n${told('6. Attic')}`;
    expect(link([section(1, text)], ['1', '2', '3', '4', '5', '6']).findings).toEqual([]);
  });

  it('is looked for in the pages that were given only', () => {
    const sections = [section(1, told('1. Porch', '2. Hall')), section(2, told('1. Quay', '2. Boat House')), section(3, told('3. Pier'))];
    expect(at(sections, ['1', '2', '3'], { from: 2, to: 2 })).toEqual({ 1: '2/1', 2: '2/1', 3: '2/1' });
  });

  it('is for a part of a room that of the room, with a remark, and the room then has its label', () => {
    const { places, findings } = link([section(1, 'Nothing.'), section(2, told('11. Porch', '12. Barracks'))], ['11', '12a', '12b']);
    expect(places.slice(1)).toEqual(['12a', '12b'].map((label) => ({ label, section: ref(2), page: 1, exact: false })));
    expect(findings).toEqual([{ kind: 'not in book', labels: ['12a', '12b'] }]);
  });

  describe('whose numbers have a letter before them', () => {
    const LETTERED = [section(1, 'Nothing.'), section(2, told('B1. Porch', 'B2. Hall', 'B3. Attic'))];

    it('is found without it, and not said to be missing', () => {
      expect(link(LETTERED, ['1', '2', 'b3', 'B2'])).toMatchObject({ places: ['1', '2', 'b3', 'B2'].map((label) => ({ label, section: ref(2), exact: true })), findings: [] });
      expect(link(LETTERED, ['1', '3', '7']).findings).toEqual([{ kind: 'not labelled', numbers: ['B2'] }, { kind: 'not in book', labels: ['7'] }]);
      expect(link(LETTERED, ['2a', '1', '3'])).toMatchObject({ places: [{ section: ref(2), exact: false }, {}, {}], findings: [{ kind: 'not in book', labels: ['2a'] }] });
    });

    it.each([['another letter', 'C1. Quay'], ['no letter', '9. Quay']])('is not, where some have %s', (_what, other) => {
      expect(link([...LETTERED, section(3, told(other))], ['2']).places).toMatchObject([{ exact: false }]);
    });
  });

  it('is for a word the section with that title', () => {
    const sections = [section(1, WORDS), section(2, WORDS, { title: 'The Old Stable' }), section(3, WORDS)];
    expect(link(sections, ['stable', 'well'])).toMatchObject({ places: [{ section: ref(2), exact: true }, { section: ref(1), exact: false }], findings: [{ kind: 'not in book', labels: ['well'] }] });
    expect(link([section(1, WORDS), section(2, WORDS, { title: '' })], ['?']).places[0]!.exact).toBe(false);
  });
});

describe('the numbers that no room has', () => {
  const FLOORS = [section(1, told('1. Porch', '2A. Hall', '2B. Loft', '2C. Attic', '3. Yard', '3A. Shed', '4D. Well'))];
  const missing = (labels: string[], elsewhere: string[] = [], sections = FLOORS) => linkRooms(sections, { from: 1, to: 1 }, labels, { elsewhere }).findings.flatMap((finding) => (finding.kind === 'not labelled' ? finding.numbers : []));

  it('are only those that belong with its labels, where these have letters', () => {
    expect(missing(['2A', '2b'])).toEqual(['2C']);
    expect(missing(['2A', '3'])).toEqual(['2B', '2C', '3A']);
    expect(missing(['B1', 'B3'], [], [section(1, told('A1. Quay', 'A2. Pier', 'B1. Porch', 'B2. Hall', 'B3. Attic'))])).toEqual(['B2']);
  });

  it('are all where these are plain numbers or words', () => {
    expect(missing(['1', '3'])).toEqual(['2A', '2B', '2C', '3A', '4D']);
    expect(missing(['kitchen'])).toContain('4D');
  });

  it('are not those that are known from elsewhere', () => {
    expect(missing(['2A'], ['2c', 'kitchen'])).toEqual(['2B']);
    expect(missing(['1', '3'], ['2A', '4D'])).toEqual(['2B', '2C', '3A']);
    expect(missing(['1'], ['2'], [section(1, told('B1. Porch', 'B2. Hall', 'B3. Attic'))])).toEqual(['B3']);
  });
});

describe('the pages that the user gave', () => {
  const sections = [section(1, told('1. Porch')), section(2, WORDS, { lastPage: 4 }), section(1, told('1. Den'), { file: OTHER, role: 'document' })];

  it('are of the book, or of another file by its number or its hash', () => {
    expect(filesOf(sections)).toEqual([{ number: 1, file: BOOK, role: 'book' }, { number: 2, file: OTHER, role: 'document' }]);
    expect(linkRooms(sections, { from: 1, to: 1 }, ['1']).places[0]!.section).toBe(ref(1));
    for (const file of [2, OTHER]) expect(linkRooms(sections, { from: 1, to: 1, file }, ['1'])).toMatchObject({ file: OTHER, places: [{ section: ref(1, OTHER) }] });
  });

  it('are a problem if they or the file are not there', () => {
    expect(linkRooms(sections, { from: 3, to: 5 }, ['1'])).toEqual({ places: [], findings: [{ kind: 'no page', page: 5 }] });
    expect(linkRooms(sections, { from: 1, to: 1, file: 3 }, ['1'])).toEqual({ places: [], findings: [{ kind: 'no file', file: 3 }] });
  });

  it('go by the number of pages of the file, if that is given', () => {
    expect(linkRooms(sections, { from: 3, to: 5 }, [], { pages: 6 }).findings).toEqual([]);
  });

  it('may have no text, and then a room has no place', () => {
    expect(linkRooms([section(1, WORDS), section(3, WORDS)], { from: 2, to: 2 }, ['1'])).toEqual({ file: BOOK, places: [{ label: '1', exact: false }], findings: [{ kind: 'not in book', labels: ['1'] }] });
  });
});

it('counts what is found, and gives no words', () => {
  const sections = [section(1, told('1. Porch', '2. Hall', '5. Attic')), section(2, `1. Rat\n2. Bat\n3. Cat\n${WORDS}`)];
  expect(countHeadings(sections, { from: 1, to: 2 }, ['1', '2', '3'])).toEqual({ sections: 2, numberedLines: 6, headings: 3, asTitles: 0, inSequence: 2, missingBetween: 2, labels: 3, found: 2, notFound: 1, notLabelled: 1 });
});

it('is quick on a long range of pages', () => {
  const sections = Array.from({ length: 300 }, (_, i) => section(i + 1, told(...Array.from({ length: 10 }, (_unused, n) => `${((i * 10 + n) % 90) + 1}. Some Hall`))));
  const start = performance.now();
  linkRooms(sections, { from: 1, to: 300 }, ['1', '2']);
  expect(performance.now() - start).toBeLessThan(1_500);
});
