import { type ActionEvent, type ChatEvent, LIMITS, MAX_PAYLOAD_BYTES, type RollData, type RollResultEvent, clip, parseModuleMessage } from '@dungeon/shared';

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
  /** See `isTyped`. */
  typed: boolean;
  /** The roll request it says it answers. */
  answers: string | null;
  rolls: RollData[];
  /** What its author did with a sheet, without being asked. */
  action: ActionEvent | null;
}

/**
 * Whether a person typed a message, as opposed to a roll or a card that Foundry or dnd5e made.
 * Foundry 13.351 marks what is typed in the chat box (`ChatLog#processMessage`) with the style OOC,
 * IC or EMOTE, but a whisper only with the notification sound. Nothing else in it or in dnd5e 5.2.5
 * uses either. Item cards and death save results carry no mark at all, so this cannot look for those.
 */
export function isTyped(
  message: { type: string; style: number; whisper: string[]; rolls: number; sound: string | null },
  notificationSound: string,
): boolean {
  if (message.type !== 'base' || message.rolls > 0) return false;
  return message.style !== 0 || (message.whisper.length > 0 && message.sound === notificationSound);
}

/**
 * The event for a message the DM should answer, or null. Every client receives every whisper, so
 * those between other users are left out here. Foundry limits neither text nor recipients; cut to
 * the protocol's limits, an event always fits in MAX_PAYLOAD_BYTES.
 */
export function toChatEvent(entry: ChatLogEntry, dmUserId: string): ChatEvent | null {
  const { author, whisper } = entry;
  if (!entry.typed || !author || author.id === dmUserId) return null;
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

/**
 * The event for a roll that answers a request, or null. The player's client wrote all of it, so
 * what the protocol would refuse, or is too big to send, is left out here.
 */
export function toRollResult(entry: ChatLogEntry, dmUserId: string): RollResultEvent | null {
  const { author, actorId, answers } = entry;
  if (!answers || !author || !actorId || author.id === dmUserId) return null;
  const raw = JSON.stringify({
    type: 'roll-result',
    messageId: entry.id,
    requestId: answers,
    author: { userId: author.id, name: clip(author.name, LIMITS.name), isGm: author.isGM },
    actor: { id: actorId, ownedByAuthor: entry.actorOwnedByAuthor },
    rolls: entry.rolls,
  } satisfies RollResultEvent);
  if (new TextEncoder().encode(raw).length > MAX_PAYLOAD_BYTES) return null;
  const parsed = parseModuleMessage(raw);
  return parsed.ok && parsed.message.type === 'roll-result' ? parsed.message : null;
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
