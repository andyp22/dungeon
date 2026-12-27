import { type ChatEvent, LIMITS } from '@dungeon/shared';

/** What the bridge needs of a chat message. Read from Foundry in `foundry.ts`. */
export interface ChatLogEntry {
  id: string;
  /** Null once the user is deleted. */
  author: { id: string; name: string; isGM: boolean } | null;
  alias: string | null;
  actorId: string | null;
  actorOwnedByAuthor: boolean;
  content: string;
  /** User ids. Empty for a public message. */
  whisper: string[];
}

/** Cuts text to at most `max` characters, never through the middle of one. */
export const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).toWellFormed()}…` : text;

/**
 * The event for a message the DM should answer, or null. Every client receives every whisper, so
 * those between other users are left out here. Foundry limits neither text nor recipients; cut to
 * the protocol's limits, an event always fits in MAX_PAYLOAD_BYTES.
 */
export function toChatEvent(entry: ChatLogEntry, dmUserId: string): ChatEvent | null {
  const { author, whisper } = entry;
  if (!author || author.id === dmUserId) return null;
  if (whisper.length > 0 && !whisper.includes(dmUserId)) return null;
  return {
    type: 'chat',
    messageId: entry.id,
    author: { userId: author.id, name: clip(author.name, LIMITS.name), isGm: author.isGM },
    speaker: {
      alias: clip(entry.alias ?? '', LIMITS.name),
      actor: entry.actorId ? { id: entry.actorId, ownedByAuthor: entry.actorOwnedByAuthor } : null,
    },
    content: clip(entry.content, LIMITS.content),
    whisperTo:
      whisper.length > LIMITS.whisperTo
        ? [dmUserId, ...whisper.filter((id) => id !== dmUserId)].slice(0, LIMITS.whisperTo)
        : whisper,
  };
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };

/**
 * Plain text as the HTML of a chat message. When it shows a message, Foundry also turns [[1d20]],
 * @UUID[...] and dnd5e's &Reference[...] into rolls and links, even in escaped text. An invisible
 * word joiner (U+2060) before the bracket stops that.
 */
export const toChatHtml = (text: string) =>
  text
    .replace(/\[(?=\[)/g, '[\u2060')
    .replace(/([@&]\w+)\[/g, '$1\u2060[')
    .replace(/[&<>"']/g, (character) => ENTITIES[character] ?? character)
    .replace(/\r?\n/g, '<br>');
