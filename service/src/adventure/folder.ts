// The PDFs of a folder as an adventure. Nothing here says what is in them.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { type Pdf, readPdf } from './pdf';
import { type Section, sections } from './sections';

export interface AdventureFile {
  /** From the folder, with forward slashes. */
  path: string;
  /** SHA-256 of the file. */
  hash: string;
  pages: number;
  /** The book is the file with the most pages. */
  role: 'book' | 'document';
  sections: Section[];
}

export interface Folder {
  files: AdventureFile[];
  /** How many PDFs there are. */
  found: number;
  /** Without text. */
  skipped: number;
  /** With the same contents as an earlier one. */
  duplicates: number;
  /** By their place in the order of the paths, counted from 1, with the kind of error. */
  failed: { number: number; kind: string }[];
}

/** Fewer letters a page than this, on average, is a PDF of pictures or a blank form: headers and page numbers only. */
const TEXT = 200;

const hasText = ({ pages }: Pdf) =>
  pages.reduce((sum, page) => sum + page.lines.reduce((of, line) => of + line.text.replace(/[^\p{L}]/gu, '').length, 0), 0) >= TEXT * pages.length;

export async function readFolder(folder: string): Promise<Folder> {
  const paths = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.pdf$/i.test(entry.name))
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    // The same order on every system, so that a number always means the same file.
    .sort();

  const read: Folder = { files: [], found: paths.length, skipped: 0, duplicates: 0, failed: [] };
  const seen = new Set<string>();
  for (const [i, path] of paths.entries()) {
    try {
      const data = await readFile(join(folder, path));
      const hash = createHash('sha256').update(data).digest('hex');
      if (seen.has(hash)) {
        read.duplicates++;
        continue;
      }
      seen.add(hash);
      const pdf = await readPdf(data);
      if (!hasText(pdf)) read.skipped++;
      else read.files.push({ path, hash, pages: pdf.pages.length, role: 'document', sections: sections(pdf) });
    } catch (error) {
      // The message could quote the file, so only the kind of error is kept.
      // pdfjs gives some of its errors a number as their code, which says nothing.
      const { code } = error as { code?: unknown };
      const kind = typeof code === 'string' ? code : error instanceof Error ? error.name : 'unknown error';
      read.failed.push({ number: i + 1, kind });
    }
  }
  const book = read.files.reduce<AdventureFile | undefined>((most, file) => (most && most.pages >= file.pages ? most : file), undefined);
  if (book) book.role = 'book';
  return read;
}
