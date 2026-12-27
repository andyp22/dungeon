import { MODULE_ID } from '@dungeon/shared';
import { type ChatLogEntry, toChatHtml } from './chat';

/** Everything the bridge needs from Foundry, so that unit tests can replace it. */
export interface Foundry {
  worldId: string;
  userId: string;
  versions: { foundry: string; system: string; module: string };
  /** Whether this client has its connection to the Foundry server. */
  connected(): boolean;
  /** The whole chat log, oldest first, with whispers. */
  chatLog(): ChatLogEntry[];
  /** Posts plain text publicly as the DM and gives the message id. */
  postChat(text: string): Promise<string>;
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
    [...game.messages].map(({ id, author, alias, speaker, content, whisper }) => ({
      id,
      author,
      alias,
      actorId: speaker.actor,
      actorOwnedByAuthor:
        !!author && !!speaker.actor && (game.actors.get(speaker.actor)?.testUserPermission(author, 'OWNER') ?? false),
      content,
      whisper,
    })),
  async postChat(text) {
    const message = await ChatMessage.implementation.create({
      content: toChatHtml(text),
      speaker: { alias: game.user.name },
    });
    if (!message) throw new Error('Foundry did not create the message');
    return message.id;
  },
});
