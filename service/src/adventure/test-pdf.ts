// Makes small PDFs for tests, so that no test needs a real book.

export interface TestLine {
  text: string;
  x?: number;
  y: number;
  size?: number;
  /** Written sideways, as a watermark in a margin is. */
  sideways?: boolean;
  /** How far it rises for each point along, as a line of a crooked scan does. */
  tilt?: number;
}

export interface TestMark {
  title: string;
  /** Counted from 1. */
  page: number;
  children?: TestMark[];
  /** It leads to its page through a named destination. */
  named?: string;
}

/** A PDF of 600 by 800 point pages. A soft hyphen (U+00AD) in a line is kept as one. */
export function testPdf(pages: TestLine[][], marks: TestMark[] = []): Uint8Array {
  const objects: string[] = [];
  const add = (body = '') => objects.push(body);
  const set = (id: number, body: string) => (objects[id - 1] = body);
  const stream = (body: string) => `<< /Length ${body.length} >>\nstream\n${body}\nendstream`;
  const escape = (s: string) => s.replace(/[\\()]/g, '\\$&');

  const catalog = add();
  const tree = add();
  const toUnicode = add(
    stream(
      '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /T def 1 begincodespacerange <00> <ff> endcodespacerange 1 beginbfchar <ad> <00ad> endbfchar endcmap CMapName currentdict /CMap defineresource pop end end',
    ),
  );
  const font = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode ${toUnicode} 0 R >>`);
  const destinations: string[] = [];
  const pageIds = pages.map((lines) => {
    const content = lines
      .map(({ text, x = 50, y, size = 10, sideways, tilt = 0 }) => `BT /F ${size} Tf ${sideways ? `0 1 -1 0 ${x} ${y}` : `1 ${tilt} 0 1 ${x} ${y}`} Tm (${escape(text)}) Tj ET`)
      .join('\n');
    const contents = add(stream(content));
    return add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F ${font} 0 R >> >> /Contents ${contents} 0 R >>`);
  });

  const outline = (list: TestMark[], parent: number): number[] => {
    const ids = list.map(() => add());
    list.forEach((mark, i) => {
      const kids = outline(mark.children ?? [], ids[i]!);
      const to = `[${pageIds[mark.page - 1]} 0 R /XYZ 0 800 0]`;
      if (mark.named) destinations.push(`/${mark.named} ${to}`);
      set(
        ids[i]!,
        `<< /Title (${escape(mark.title)}) /Parent ${parent} 0 R /Dest ${mark.named ? `/${mark.named}` : to}` +
          (i > 0 ? ` /Prev ${ids[i - 1]} 0 R` : '') +
          (i < ids.length - 1 ? ` /Next ${ids[i + 1]} 0 R` : '') +
          (kids.length ? ` /First ${kids[0]} 0 R /Last ${kids.at(-1)} 0 R /Count ${kids.length}` : '') +
          ' >>',
      );
    });
    return ids;
  };
  const root = add();
  const top = outline(marks, root);
  set(root, `<< /Type /Outlines${top.length ? ` /First ${top[0]} 0 R /Last ${top.at(-1)} 0 R /Count ${top.length}` : ''} >>`);
  set(catalog, `<< /Type /Catalog /Pages ${tree} 0 R /Outlines ${root} 0 R /Dests << ${destinations.join(' ')} >> >>`);
  set(tree, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);

  // One byte a character, so that offsets are lengths.
  let file = '%PDF-1.7\n';
  const offsets = objects.map((body, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Uint8Array.from(file, (c) => c.charCodeAt(0));
}

/** A PDF with as much text on each page as a page of a book has, under a heading. */
export function textPdf(heading: string, pages: number): Uint8Array {
  return testPdf(
    Array.from({ length: pages }, (_, page) => [
      ...(page === 0 ? [{ text: heading, y: 700, size: 18 }] : []),
      ...Array.from({ length: 8 }, (_, i) => ({ text: `The ${heading} goes on with line ${i} of page ${page}, and on.`, y: 650 - i * 14 })),
    ]),
  );
}

/** A PDF that asks for a password. */
export function lockedPdf(): Uint8Array {
  const nothing = `<${'00'.repeat(32)}>`;
  const lock = `/Encrypt << /Filter /Standard /V 1 /R 2 /O ${nothing} /U ${nothing} /P -4 >> /ID [<00> <00>]`;
  // In the trailer, so that the offsets before it still hold.
  const file = String.fromCharCode(...textPdf('Locked', 1)).replace('/Root', `${lock} /Root`);
  return Uint8Array.from(file, (c) => c.charCodeAt(0));
}
