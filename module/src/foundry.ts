import { MODULE_ID } from '@dungeon/shared';
import { type ChatLogEntry, isTyped, toChatHtml } from './chat';

/** Everything the bridge needs from Foundry, so that unit tests can replace it. */
export interface Foundry {
  worldId: string;
  userId: string;
  versions: { foundry: string; system: string; module: string };
  /** Whether this client has its connection to the Foundry server. */
  connected(): boolean;
  /** The whole chat log, oldest first, with whispers. */
  chatLog(): ChatLogEntry[];
  /** Posts plain text as the DM and gives the message id. A whisper to the users `to`, or public if it is empty. */
  postChat(text: string, to: string[]): Promise<string>;
}

/** Foundry as this client sees it. Use it once the game is ready. */
export const currentFoundry = (): Foundry => ({
  worldId: game.world.id,
  userId: game.user.id,
  versions: {
    foundry: game.version,
    system: game.system.version,
    module: game.modules.get(MODULE_ID)?.version ?? '',
  },
  connected: () => game.socket.connected,
  chatLog: () =>
    [...game.messages].map(({ id, author, alias, speaker, content, whisper, type, style, rolls, sound }) => ({
      id,
      author,
      alias,
      actorId: speaker.actor,
      actorOwnedByAuthor:
        !!author && !!speaker.actor && (game.actors.get(speaker.actor)?.testUserPermission(author, 'OWNER') ?? false),
      content,
      whisper,
      typed: isTyped({ type, style, whisper, rolls: rolls.length, sound }, CONFIG.sounds.notification),
    })),
  async postChat(text, to) {
    const message = await ChatMessage.implementation.create({
      content: toChatHtml(text),
      speaker: { alias: game.user.name },
      whisper: to,
    });
    if (!message) throw new Error('Foundry did not create the message');
    return message.id;
  },
});
