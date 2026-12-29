import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFolder } from './folder';
import { lockedPdf, testPdf, textPdf } from './test-pdf';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dungeon-adventure-'));
});
afterEach(() => rmSync(folder, { recursive: true }));

const put = (path: string, data: Uint8Array | string) => {
  mkdirSync(join(folder, path, '..'), { recursive: true });
  writeFileSync(join(folder, path), data);
};

describe('readFolder', () => {
  it('reads the PDFs of a folder and those under it, and nothing else', async () => {
    const tale = textPdf('Tale', 1);
    put('sub/deeper/tale.PDF', tale);
    put('numbers.txt', '15 14 13');
    put('map.png', 'not a picture');
    expect(await readFolder(folder)).toEqual({
      files: [
        {
          path: 'sub/deeper/tale.PDF',
          hash: createHash('sha256').update(tale).digest('hex'),
          pages: 1,
          role: 'book',
          sections: [expect.objectContaining({ title: 'Tale', page: 1, lastPage: 1 })],
        },
      ],
      found: 1,
      skipped: 0,
      duplicates: 0,
      failed: [],
    });
  });

  it('takes the file with the most pages for the book', async () => {
    put('a.pdf', textPdf('Short', 1));
    put('b.pdf', textPdf('Long', 3));
    put('c.pdf', textPdf('Middle', 2));
    const { files } = await readFolder(folder);
    expect(files.map(({ path, pages, role }) => [path, pages, role])).toEqual([
      ['a.pdf', 1, 'document'],
      ['b.pdf', 3, 'book'],
      ['c.pdf', 2, 'document'],
    ]);
  });

  it('skips a PDF without text, though it has page numbers, and never takes it for the book', async () => {
    put('tale.pdf', textPdf('Tale', 1));
    put('pictures.pdf', testPdf(Array.from({ length: 5 }, (_, i) => [{ text: 'Page heading of a picture', y: 780 }, { text: String(i + 1), y: 20 }])));
    put('blank.pdf', testPdf([[], []]));
    const read = await readFolder(folder);
    expect(read).toMatchObject({ found: 3, skipped: 2, failed: [] });
    expect(read.files.map(({ path, role }) => [path, role])).toEqual([['tale.pdf', 'book']]);
  });

  it('reads a file that is there twice only once', async () => {
    put('a.pdf', textPdf('Tale', 1));
    put('b/copy.pdf', textPdf('Tale', 1));
    const read = await readFolder(folder);
    expect(read).toMatchObject({ found: 2, duplicates: 1 });
    expect(read.files.map((file) => file.path)).toEqual(['a.pdf']);
  });

  it('says of a file that asks for a password that it does', async () => {
    put('a.pdf', lockedPdf());
    expect((await readFolder(folder)).failed).toEqual([{ number: 1, kind: 'PasswordException' }]);
  });

  it('names a file that cannot be read by its place among the paths, and reads the others', async () => {
    put('a.pdf', textPdf('Tale', 1));
    put('b.pdf', 'Secret words that are no PDF');
    put('c.pdf', textPdf('Other', 1));
    const read = await readFolder(folder);
    expect(read.failed).toEqual([{ number: 2, kind: 'InvalidPDFException' }]);
    expect(read.files).toHaveLength(2);
  });
});
