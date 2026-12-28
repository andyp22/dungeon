import { type ActionEvent, LIMITS, MAX_PAYLOAD_BYTES, type PlayerAction, clip, parseModuleMessage } from '@dungeon/shared';
import { answerOf } from './cards';
import { findCreature, inParty, named, squares, startedCombat, tokenCreatureId } from './creatures';
import { rollData } from './rolls';

/** What the protocol would refuse, or is too big to send, is left out here: it may be a player's writing. */
function checked(event: ActionEvent): ActionEvent | null {
  const raw = JSON.stringify(event);
  if (new TextEncoder().encode(raw).length > MAX_PAYLOAD_BYTES) return null;
  const parsed = parseModuleMessage(raw);
  return parsed.ok && parsed.message.type === 'action' ? parsed.message : null;
}

const authorOf = ({ id, name, isGM }: FoundryUser): ActionEvent['author'] => ({ userId: id, name: clip(name, LIMITS.name), isGm: isGM });

/** What `dnd5e` 5.2.5 writes on the messages of its items and rolls. */
interface DnD5eFlags {
  messageType?: unknown;
  roll?: { type?: unknown };
  item?: { id?: string };
  activity?: { type?: string };
  targets?: { name: string; uuid: string; ac: number | null }[];
  use?: { spellLevel?: number };
}

/** The creature that a document's id names, whether a token's own actor or one of the world. */
function creatureOf(uuid: string): string | null {
  const [, scene, token] = /^Scene\.(\w{16})\.Token\.(\w{16})(?:\.|$)/.exec(uuid) ?? [];
  if (scene && token) return tokenIn(scene, token) ?? `${scene}.${token}`;
  return /^Actor\.(\w{16})$/.exec(uuid)?.[1] ?? null;
}
function tokenIn(scene: string, id: string): string | null {
  const token = game.scenes.get(scene)?.tokens.get(id);
  return token ? tokenCreatureId(token) : null;
}

/**
 * What a chat message says its author did with a sheet, or null. Its author's client wrote it, so it
 * can hold anything. Answers to roll cards go another way, and dice that were only typed are talk.
 */
export function claimedAction(message: FoundryChatMessage, dmUserId: string): ActionEvent | null {
  try {
    const { id, author, speaker, whisper, flags } = message;
    if (!author || author.id === dmUserId || answerOf(message)) return null;
    if (whisper.length && !whisper.includes(dmUserId)) return null;
    const about = flags.dnd5e as DnD5eFlags | undefined;
    const rollType = about?.roll?.type;
    const isUse = about?.messageType === 'usage';
    if (!about || (!isUse && typeof rollType !== 'string')) return null;

    const token = speaker.scene && speaker.token ? game.scenes.get(speaker.scene)?.tokens.get(speaker.token) : undefined;
    const actor = token?.actor ?? (speaker.actor ? game.actors.get(speaker.actor) : undefined);
    if (!actor?.testUserPermission(author, 'OWNER')) return null;
    const item = about.item?.id === undefined ? undefined : actor.items.get(about.item.id);
    const targets = (about.targets ?? []).slice(0, LIMITS.targets).map(({ name, uuid, ac }) => ({ id: creatureOf(uuid), name: named(name), ac: ac ?? null }));
    const action: PlayerAction = isUse
      ? { kind: 'use', item: named(item?.name), activity: about.activity?.type ?? null, spellLevel: about.use?.spellLevel ?? null, targets }
      : { kind: 'roll', roll: rollType as string, item: item ? named(item.name) : null, rolls: message.rolls.map(rollData), targets };
    return checked({
      type: 'action', messageId: id, author: authorOf(author), creature: { id: token ? tokenCreatureId(token) : actor.id, name: named(token?.name ?? actor.name) }, private: whisper.length > 0, action,
    });
  } catch {
    return null;
  }
}

/**
 * Notes what others do on the map: tokens they move while there is a fight, and hit points they
 * change. No document keeps that, so it waits here until the service has it. After a reload of the
 * page only the outcome is known, which the DM reads from the scene.
 */
export function watchActions(dmUserId: string, changed: () => void) {
  let waiting: ActionEvent[] = [];
  const note = (user: FoundryUser | undefined, read: () => Pick<ActionEvent, 'creature' | 'action'> | null) => {
    if (!user || user.id === dmUserId) return;
    try {
      const done = read();
      const event = done && checked({ type: 'action', messageId: foundry.utils.randomID(), author: authorOf(user), private: false, ...done });
      if (!event) return;
      waiting.push(event);
      changed();
    } catch {
      // It cannot be read, and must not break Foundry's own work.
    }
  };

  Hooks.on('moveToken', (token, movement, _operation, user) =>
    note(user, () => {
      if (!startedCombat()) return null;
      const map = squares(token.parent);
      const [from, to] = [map.at(movement.origin), map.at(movement.destination)];
      const steps = Math.max(Math.abs(to.col - from.col), Math.abs(to.row - from.row));
      if (!steps) return null;
      return { creature: { id: tokenCreatureId(token), name: named(token.name) }, action: { kind: 'move', from, to, feet: steps * token.parent.grid.distance } };
    }),
  );
  Hooks.on('updateActor', (actor, _changes, options, userId) =>
    note([...game.users].find(({ id }) => id === userId), () => {
      const old = options.dnd5e?.hp;
      if (!old) return null;
      const { hp } = actor.system.attributes;
      const [before, after] = [{ value: old.value, temp: old.temp ?? 0 }, { value: hp.value, temp: hp.temp ?? 0 }];
      if (before.value === after.value && before.temp === after.temp) return null;
      const id = actor.token ? tokenCreatureId(actor.token) : actor.id;
      // The rest of the world is none of the DM's business.
      if (!inParty(actor)) findCreature(id);
      return { creature: { id, name: named(actor.token?.name ?? actor.name) }, action: { kind: 'hp', before, after } };
    }),
  );

  return {
    waiting: () => waiting,
    received: (id: string) => void (waiting = waiting.filter(({ messageId }) => messageId !== id)),
  };
}
