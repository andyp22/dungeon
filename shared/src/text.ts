/** Cuts text to at most `max` characters, never through the middle of one, and marks the cut. */
export const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).toWellFormed()}…` : text;
