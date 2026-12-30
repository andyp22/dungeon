/** Cuts text to at most `max` characters, never through the middle of one, and marks the cut. */
export const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).toWellFormed()}…` : text;

/** Cuts text into pages of at most `size`, at the ends of lines, or of words where a line is too long. */
export function pagesOf(text: string, size: number): string[] {
  const pages: string[] = [];
  for (let start = 0; start < text.length || !pages.length; ) {
    let end = start + size;
    if (end < text.length) {
      const window = text.slice(start, end);
      const cut = [window.lastIndexOf('\n'), window.lastIndexOf(' ')].find((at) => at > size / 2);
      if (cut !== undefined) end = start + cut + 1;
      // Not through the middle of a character.
      else if (/[\ud800-\udbff]$/.test(window)) end -= 1;
    }
    pages.push(text.slice(start, end));
    start = end;
  }
  return pages;
}
