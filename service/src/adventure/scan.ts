// Finds the pictures of an adventure in its folder, and reads them. Nothing here says what they are called.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { Canvas } from '@napi-rs/canvas';
import { Refused } from './failure';
import { type PdfPicture, type PdfPictures, openPictures } from './pdf-pictures';
import { decode } from './picture';

export interface Found {
  hash: string;
  /** Counted from 1: the files in the order of their paths, and then the pictures in the PDFs. */
  number: number;
  /** From the folder, with forward slashes. */
  path: string;
  /** Where it is in a PDF. */
  at?: Pick<PdfPicture, 'page' | 'index'>;
}

export interface Scan {
  /** Each once. */
  pictures: Found[];
  files: number;
  inPdfs: number;
  twice: number;
  /** All that could be read was. Else a picture that is missing may still be there. */
  filesRead: boolean;
  pdfsRead: boolean;
}

export const hashOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function openFolder(folder: string) {
  let open: { path: string; pdf: PdfPictures } | undefined;
  const close = async () => {
    await open?.pdf.close();
    open = undefined;
  };
  /** One at a time, as a book can take hundreds of megabytes. */
  async function pdfAt(path: string): Promise<PdfPictures> {
    if (open?.path !== path) {
      await close();
      open = { path, pdf: await openPictures(await readFile(join(folder, path))) };
    }
    return open.pdf;
  }

  return {
    close,

    /** Rejects if the folder cannot be read. `known` is given the pixels of each picture whose hash `isKnown`, for as long as it runs. */
    async scan({ pdfs, isKnown, known, failed }: {
      pdfs: boolean;
      isKnown: (hash: string) => boolean;
      known: (hash: string, canvas: Canvas) => void;
      failed: (what: string, error: unknown) => void;
    }): Promise<Scan> {
      const paths = (await readdir(folder, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
        // The same order on every system, so that a number always means the same file.
        .sort();
      const files = paths.filter((path) => /\.(png|jpe?g|webp)$/i.test(path));
      const documents = pdfs ? paths.filter((path) => /\.pdf$/i.test(path)) : [];
      const found = new Map<string, Found>();
      const scan: Scan = { pictures: [], files: files.length, inPdfs: 0, twice: 0, filesRead: true, pdfsRead: pdfs };
      const add = (picture: Found) => {
        if (found.has(picture.hash)) scan.twice++;
        else found.set(picture.hash, picture);
      };
      for (const [i, path] of files.entries()) {
        try {
          const bytes = await readFile(join(folder, path));
          const hash = hashOf(bytes);
          if (isKnown(hash) && !found.has(hash)) known(hash, await decode(bytes));
          add({ hash, number: i + 1, path });
        } catch (error) {
          scan.filesRead = false;
          failed(`Picture ${i + 1}`, error);
        }
      }
      for (const [i, path] of documents.entries()) {
        try {
          const { pictures, failed: pages } = await (await pdfAt(path)).list((hash, canvas) => {
            if (isKnown(hash) && !found.has(hash)) known(hash, canvas);
          });
          for (const { hash, page, index } of pictures) add({ hash, number: files.length + ++scan.inPdfs, path, at: { page, index } });
          for (const error of pages) {
            scan.pdfsRead = false;
            failed(`A page of PDF file ${i + 1} of ${documents.length}`, error);
          }
        } catch (error) {
          scan.pdfsRead = false;
          failed(`PDF file ${i + 1} of ${documents.length}`, error);
        }
      }
      scan.pictures = [...found.values()];
      return scan;
    },

    /** The file of a picture that is one. */
    async bytes({ path, hash }: Found): Promise<Buffer> {
      const bytes = await readFile(join(folder, path));
      if (hashOf(bytes) !== hash) throw new Refused('the file changed');
      return bytes;
    },

    /** What is black at the edge of one in a PDF is white, unless it is asked for as it is stored. */
    async canvas(picture: Found, asStored = false): Promise<Canvas> {
      return picture.at ? (await pdfAt(picture.path)).picture(picture.at, asStored) : decode(await this.bytes(picture));
    },
  };
}
