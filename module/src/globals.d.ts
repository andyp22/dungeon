/**
 * The parts of Foundry's client API this module uses, written by hand from Foundry 13.351. Add to
 * it only what is used, after checking the installed version.
 */
declare const Hooks: {
  once(name: 'init' | 'ready', run: () => void | Promise<void>): number;
  /** Runs on every client, after the message is in `game.messages`. */
  on(name: 'createChatMessage', run: () => void): number;
};

interface FoundryUser {
  id: string;
  name: string;
  isGM: boolean;
}

interface FoundryChatMessage {
  id: string;
  /** Null once the user is deleted. */
  author: FoundryUser | null;
  /** The speaker's alias, or the name of the actor or author. */
  alias: string;
  speaker: { actor: string | null };
  content: string;
  /** User ids. */
  whisper: string[];
  /** `base`, or a sub-type of the system: dnd5e has `request`, `rest` and `turn`. */
  type: string;
  /** `CONST.CHAT_MESSAGE_STYLES`: 0 other, 1 out of character, 2 in character, 3 emote. */
  style: number;
  rolls: object[];
  sound: string | null;
}

declare const ChatMessage: {
  implementation: {
    /** Gives undefined if a hook cancels the creation. */
    create(data: { content: string; speaker: { alias: string }; whisper: string[] }): Promise<FoundryChatMessage | undefined>;
  };
};

declare const CONFIG: { sounds: { notification: string } };

declare const game: {
  version: string;
  world: { id: string };
  system: { version: string };
  modules: Map<string, { version: string }>;
  user: FoundryUser;
  actors: Map<string, { testUserPermission(user: FoundryUser, level: 'OWNER'): boolean }>;
  /** All of the world's messages, sorted by time when the page loads. */
  messages: Iterable<FoundryChatMessage>;
  settings: {
    register(
      namespace: string,
      key: string,
      setting: { scope: 'client'; config: boolean; type: ObjectConstructor; default: object },
    ): void;
    get(namespace: string, key: string): unknown;
  };
  /** A socket.io client. */
  socket: { connected: boolean; io: { on(event: 'reconnect', run: () => void): void } };
};
