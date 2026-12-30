// Takes one picture of a book as it is printed, by the start of its hash, and stores it as it is worked on (cut and sized, with nothing painted out).
// Usage: npx tsx spikes/phase8/walls-original.ts <pdf> <start of hash> <out.png> <first page> <last page> [area as JSON]
// Prints the page, the size and the grid only. What it stores shows marks for the DM: keep it out of the repository.
import { readFile, writeFile } from 'node:fs/promises';
import { openPictures, pixelHash } from '../../service/src/adventure/pdf-pictures';
import { working } from '../../service/src/adventure/picture';

const [pdf, start, out, first, last, area] = process.argv.slice(2) as [string, string, string, string, string, string?];
const pictures = await openPictures(await readFile(pdf));
for (let page = Number(first); page <= Number(last); page++) {
  for (let index = 0; index < 12; index++) {
    let canvas;
    try {
      canvas = await pictures.picture({ page, index }, true);
    } catch (error) {
      if (error instanceof RangeError || !(error instanceof TypeError)) break;
      continue;
    }
    if (canvas.width * canvas.height < 400_000 || !pixelHash(canvas).startsWith(start)) continue;
    const { canvas: work, measured } = working(await pictures.picture({ page, index }), area ? JSON.parse(area) : null);
    await writeFile(out, await work.encode('png'));
    console.log(JSON.stringify({ page, index, width: work.width, height: work.height, grid: measured.grid }));
    await pictures.close();
    process.exit(0);
  }
}
await pictures.close();
