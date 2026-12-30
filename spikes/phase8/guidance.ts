// Counts how the imported adventure's guidance is matched. Prints numbers only: no names, titles or text.
import { asc, eq } from 'drizzle-orm';
import { loadEnvFile } from 'node:process';
import { GUIDANCE, readBook } from '../../service/src/adventure/reading';
import { connect } from '../../service/src/db/client';
import { adventureFiles, adventureSections, adventures } from '../../service/src/db/schema';

loadEnvFile('.env');
const { db, close } = connect(process.env.DATABASE_URL!);
for (const { seq } of await db.select({ seq: adventures.seq }).from(adventures)) {
  const sections = await db
    .select({
      file: adventureFiles.hash, role: adventureFiles.role, number: adventureSections.number, title: adventureSections.title, above: adventureSections.above,
      also: adventureSections.also, page: adventureSections.page, lastPage: adventureSections.lastPage, text: adventureSections.text,
    })
    .from(adventureFiles)
    .innerJoin(adventureSections, eq(adventureSections.file, adventureFiles.seq))
    .where(eq(adventureFiles.adventure, seq))
    .orderBy(asc(adventureFiles.path), asc(adventureSections.number));
  const book = sections.filter(({ role }) => role === 'book');
  const others = sections.filter(({ role }) => role !== 'book');
  const attached = new Set<string>();
  const counts = book.map((section) => {
    const read = readBook(sections, `${section.file.slice(0, 12)}:${section.number}`, 1) as { guidance?: { section: string }[]; moreGuidance?: number };
    for (const found of read.guidance ?? []) attached.add(found.section);
    return (read.guidance?.length ?? 0) + (read.moreGuidance ?? 0);
  });
  console.log({
    bookSections: book.length,
    otherSections: others.length,
    bookWithGuidance: counts.filter((n) => n > 0).length,
    bookOverTheLimit: counts.filter((n) => n > GUIDANCE).length,
    most: Math.max(0, ...counts),
    histogram: Object.fromEntries([...new Set(counts)].sort((a, b) => a - b).map((n) => [n, counts.filter((c) => c === n).length])),
    otherPlacesAttached: attached.size,
  });
}
await close();
