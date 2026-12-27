import { LIMITS, MAX_PAYLOAD_BYTES, parseModuleMessage } from '@dungeon/shared';
import { describe, expect, it } from 'vitest';
import { type ChatLogEntry, toChatEvent, toChatHtml } from './chat';

const DM = 'dmUser0000000001';
const PLAYER = 'player0000000001';
const entry = (changes: Partial<ChatLogEntry> = {}): ChatLogEntry => ({
  id: 'message000000001',
  author: { id: PLAYER, name: 'Ann', isGM: false },
  alias: 'Tordek',
  actorId: 'actor00000000001',
  actorOwnedByAuthor: true,
  content: '<p>I open the door</p>',
  whisper: [],
  ...changes,
});

/** The event as the service would read it, which fails if it is over a limit. */
function received(changes: Partial<ChatLogEntry>) {
  const raw = JSON.stringify(toChatEvent(entry(changes), DM));
  expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
  const parsed = parseModuleMessage(raw);
  if (!parsed.ok || parsed.message.type !== 'chat') throw new Error(JSON.stringify(parsed));
  return parsed.message;
}

describe('toChatEvent', () => {
  it('describes a public message', () => {
    expect(toChatEvent(entry(), DM)).toEqual({
      type: 'chat',
      messageId: 'message000000001',
      author: { userId: PLAYER, name: 'Ann', isGm: false },
      speaker: { alias: 'Tordek', actor: { id: 'actor00000000001', ownedByAuthor: true } },
      content: '<p>I open the door</p>',
      whisperTo: [],
    });
  });

  it('allows a message without an actor or an alias', () => {
    expect(received({ actorId: null, alias: null }).speaker).toEqual({ alias: '', actor: null });
  });

  it('forwards a whisper to the DM', () => {
    expect(received({ whisper: [DM] }).whisperTo).toEqual([DM]);
  });

  it.each([
    ['a whisper the DM is not part of', { whisper: ['player0000000002'] }],
    ["the DM's own message", { author: { id: DM, name: 'Dungeon Master', isGM: true } }],
    ['a message whose author was deleted', { author: null }],
  ])('leaves out %s', (_case, changes) => {
    expect(toChatEvent(entry(changes), DM)).toBeNull();
  });

  it('shortens what is over a limit and marks the cut', () => {
    const long = 'x'.repeat(LIMITS.content + 1);
    const event = received({ content: long, alias: long, author: { id: PLAYER, name: long, isGM: false } });
    expect(event.content).toHaveLength(LIMITS.content);
    expect(event.content).toMatch(/x…$/);
    expect(event.speaker.alias).toHaveLength(LIMITS.name);
    expect(event.author.name).toHaveLength(LIMITS.name);
  });

  // JSON writes these as six bytes each. `received` checks the size.
  it('fits in one message even in the worst case', () => {
    const worst = '\u0001'.repeat(LIMITS.content * 2);
    const whisper = [DM, ...Array.from({ length: 500 }, () => PLAYER)];
    expect(received({ content: worst, alias: worst, author: { id: PLAYER, name: worst, isGM: false }, whisper })).toBeTruthy();
  });

  it('never cuts a character in half', () => {
    expect(received({ content: `x${'🐉'.repeat(LIMITS.content)}` }).content.isWellFormed()).toBe(true);
  });

  it('keeps the DM among the recipients when there are too many', () => {
    const others = Array.from({ length: LIMITS.whisperTo }, (_, i) => `u${String(i).padStart(15, '0')}`);
    const { whisperTo } = received({ whisper: [...others, DM] });
    expect(whisperTo).toHaveLength(LIMITS.whisperTo);
    expect(whisperTo).toContain(DM);
  });
});

describe('toChatHtml', () => {
  it('escapes HTML and keeps line breaks', () => {
    expect(toChatHtml(`<b>"Tom" & 'Jo'</b>\nNext\r\nLast`)).toBe(
      '&lt;b&gt;&quot;Tom&quot; &amp; &#x27;Jo&#x27;&lt;/b&gt;<br>Next<br>Last',
    );
  });

  // Foundry and dnd5e turn these into rolls and links in the text of a message.
  it.each(['[[1d20]]', '[[[1d20]]]', '[[/damage 2d6]]', '@UUID[Actor.x]{Bob}', '@Embed[x]', '&Reference[prone]'])(
    'stops %s from being anything but text',
    (text) => {
      const shown = toChatHtml(text).replace('&amp;', '&');
      expect(shown).not.toMatch(/\[\[|[@&]\w+\[/);
      expect(shown.replaceAll('\u2060', '')).toBe(text);
    },
  );
});
