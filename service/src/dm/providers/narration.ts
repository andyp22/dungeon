/** Puts a reply together from the pieces a model streams. */
export function createNarration() {
  let text = '';
  let gap = false;
  return {
    /** What follows belongs to a new paragraph. */
    break: () => {
      gap = true;
    },
    add: (piece: string) => {
      if (!piece) return;
      if (gap && text) text += '\n\n';
      gap = false;
      text += piece;
    },
    /** Forgets what was said before a tool call: it is no part of the reply, and may tell a secret. */
    clear: () => {
      text = '';
    },
    text: () => text.trim(),
  };
}
