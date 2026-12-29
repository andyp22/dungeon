import { describe, expect, it } from 'vitest';
import { readPdf } from './pdf';
import { testPdf } from './test-pdf';

describe('reading a PDF', () => {
  it('gives each page its lines in the order they are stored, with their size', async () => {
    const pdf = await readPdf(
      testPdf([
        [
          { text: 'A Heading', y: 700, size: 18 },
          { text: 'Left column,', y: 660 },
          { text: 'still left.', y: 646 },
          { text: 'Right column.', x: 320, y: 660 },
        ],
        [{ text: 'Second page.', y: 700 }],
      ]),
    );
    expect(pdf.pages.map((page) => page.lines.map((line) => line.text))).toEqual([['A Heading', 'Left column,', 'still left.', 'Right column.'], ['Second page.']]);
    expect(pdf.pages[0]!.lines.map((line) => line.size)).toEqual([18, 10, 10, 10]);
    expect(pdf.pages[0]!.height).toBe(800);
  });

  it('marks a line that ends in the middle of a word', async () => {
    const pdf = await readPdf(testPdf([[{ text: 'the town speak\u00ad', y: 700 }, { text: 'ers meet', y: 686 }]]));
    expect(pdf.pages[0]!.lines).toMatchObject([
      { text: 'the town speak', split: true },
      { text: 'ers meet', split: false },
    ]);
  });

  it('leaves out text written sideways', async () => {
    const pdf = await readPdf(testPdf([[{ text: 'Sold to someone', x: 20, y: 300, sideways: true }, { text: 'Real text.', y: 700 }]]));
    expect(pdf.pages[0]!.lines.map((line) => line.text)).toEqual(['Real text.']);
  });

  it('gives the bookmarks in order, each with its page and the bookmarks above it', async () => {
    const pdf = await readPdf(
      testPdf(
        [[{ text: 'one', y: 700 }], [{ text: 'two', y: 700 }]],
        [{ title: 'Part One', page: 1, children: [{ title: 'A Room', page: 2 }] }],
      ),
    );
    expect(pdf.marks).toEqual([
      { title: 'Part One', above: [], page: 1 },
      { title: 'A Room', above: ['Part One'], page: 2 },
    ]);
  });
});
