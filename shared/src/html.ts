const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const fromCode = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd');

/**
 * What a chat message says, without its markup. The HTML is a player's and untrusted: this is for a
 * model to read, not for showing as HTML. No pattern here scans the text again from every start.
 */
export function htmlToText(html: string): string {
  return (
    html
      .replace(/<!--[^]*?(?:-->|$)/g, '')
      .replace(/<(script|style)\b[^]*?(?:<\/\1\s*>|$)/gi, '')
      .replace(/<br\b[^<>]*>|<\/(?:p|div|li|tr|h[1-6]|blockquote|section|pre)\s*>/gi, '\n')
      .replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^'"<>])*>/gi, '')
      .replace(/&(?:#x([0-9a-f]{1,8})|#(\d{1,11})|(\w{1,10}));/gi, (entity, hex?: string, decimal?: string, name?: string) => {
        if (hex) return fromCode(parseInt(hex, 16));
        if (decimal) return fromCode(Number(decimal));
        return NAMED[name?.toLowerCase() ?? ''] ?? entity;
      })
      .toWellFormed()
      .replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n')
      // Control characters, and the invisible ones that hide or reorder text.
      .replace(/(?![\n\t])[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu, '')
      .replace(/\u00a0/g, ' ')
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}
