/**
 * The parts of Foundry's client API this module uses, written by hand from Foundry 13.351 and
 * `dnd5e` 5.2.5. Add to it only what is used, after checking the installed version.
 */
declare const Hooks: {
  once(name: 'init' | 'ready', run: () => void | Promise<void>): number;
  /** Runs on every client, after the message is in `game.messages`. */
  on(name: 'createChatMessage', run: () => void): number;
  /** Runs each time a client draws a chat message. */
  on(name: 'renderChatMessageHTML', run: (message: FoundryChatMessage, html: HTMLElement) => void): number;
  /** Runs after something in a compendium changed. */
  on(name: 'updateCompendium', run: (pack: FoundryPack) => void): number;
};

type FoundryFlags = Record<string, Record<string, unknown> | undefined>;

interface FoundryUser {
  id: string;
  name: string;
  isGM: boolean;
}

interface FoundryRoll {
  formula: string;
  total: number;
  /** Every dice term, with those inside others. */
  dice: { faces: number; results: { result: number; active?: boolean; count?: number }[] }[];
  evaluate(options?: { allowInteractive: boolean }): Promise<FoundryRoll>;
  toMessage(
    data: { speaker: object; flavor?: string; whisper?: string[]; flags: FoundryFlags },
    options: { rollMode: RollMode },
  ): Promise<FoundryChatMessage | undefined>;
}
declare const Roll: new (formula: string) => FoundryRoll;

type RollMode = 'publicroll' | 'gmroll';
interface RollMessage {
  rollMode: RollMode;
  data: { whisper?: string[]; flags: FoundryFlags };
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
  rolls: FoundryRoll[];
  sound: string | null;
  flags: FoundryFlags;
  update(changes: object): Promise<unknown>;
}

declare const ChatMessage: {
  implementation: {
    /** Gives undefined if a hook cancels the creation. */
    create(data: {
      content: string;
      speaker: { alias: string };
      whisper: string[];
      flags?: FoundryFlags;
    }): Promise<FoundryChatMessage | undefined>;
    getSpeaker(options: { actor: FoundryActor }): object;
  };
};

type RollMethod = (config: object, dialog: { configure: boolean }, message: RollMessage) => Promise<unknown[] | null>;

interface FoundryActor {
  id: string;
  name: string;
  type: string;
  /** Whether a user who is not a Game Master owns it. */
  hasPlayerOwner: boolean;
  /** The ids of its conditions and other statuses, whatever brings them. */
  statuses: Set<string>;
  items: Iterable<FoundryItem>;
  /** The system's data. Its shape is checked by `characterSchema`. */
  system: DnD5eCharacter;
  testUserPermission(user: FoundryUser, level: 'OWNER'): boolean;
  update(changes: Record<string, unknown>): Promise<unknown>;
  createEmbeddedDocuments(type: 'Item', data: object[], options: { keepId: boolean }): Promise<unknown[]>;
  toggleStatusEffect(status: string, options: { active: boolean }): Promise<unknown>;
  calculateDamage(parts: DamagePart[]): { amount: number; temp: number } | false;
  applyDamage(parts: DamagePart[]): Promise<unknown>;
  rollSkill: RollMethod;
  rollAbilityCheck: RollMethod;
  rollSavingThrow: RollMethod;
  rollToolCheck: RollMethod;
  rollDeathSave: RollMethod;
}
interface DamagePart {
  value: number;
  type: string;
  properties?: Set<string>;
}

interface DnD5eCharacter {
  abilities: Record<string, { value: number; mod: number; save: { value: number } }>;
  skills: Record<string, { total: number; passive: number }>;
  attributes: {
    hp: { value: number; max: number; temp: number | null; effectiveMax: number };
    ac: { value: number | null };
    exhaustion: number;
    inspiration: boolean;
    death: { success: number; failure: number };
  };
  details: { level: number; xp: { value: number | null }; race: { name: string } | string | null };
  traits: { ci: { value: Set<string> } };
  /** `spell1` to `spell9`, and `pact`. */
  spells: Record<string, { value: number; max: number; level: number }>;
  currency: Record<string, number>;
}

interface FoundryItem {
  id: string;
  name: string;
  type: string;
  system: {
    quantity?: number;
    equipped?: boolean;
    attuned?: boolean;
    /** Of a class. */
    levels?: number;
    identifier?: string;
    /** Of a subclass: the identifier of its class. */
    classIdentifier?: string;
  };
}

/** One entry of a compendium's index, which every client has. */
interface FoundryIndexEntry {
  _id: string;
  name: string;
  /** Left out for documents without types. */
  type?: string;
  /** Only once `getIndex` has asked for it. */
  system?: { source?: { rules?: string } };
}

/** A document, or one inside another. What it holds depends on its type and is read with care. */
interface FoundryDocument {
  _id: string | null;
  name?: string;
  type?: string;
  toObject(): Record<string, unknown>;
}

interface FoundryPack {
  /** The id, such as `dnd5e.monsters`. */
  collection: string;
  title: string;
  documentName: string;
  metadata: { packageName: string; packageType: string; flags?: { dnd5e?: { sourceBook?: string } } };
  index: Iterable<FoundryIndexEntry> & { size: number };
  getIndex(options: { fields: string[] }): Promise<unknown>;
  getDocument(id: string): Promise<FoundryDocument | null | undefined>;
  getDocuments(): Promise<FoundryDocument[]>;
}

declare const Item: {
  implementation: {
    /** The data of an item from a compendium, and of everything in it if it is a container. */
    createWithContents(items: FoundryDocument[], options: { transformFirst: (item: FoundryDocument) => object }): Promise<object[]>;
  };
};

declare const CONFIG: {
  sounds: { notification: string };
  DND5E: {
    abilities: Record<string, { label: string }>;
    skills: Record<string, { label: string }>;
    tools: Record<string, unknown>;
  };
};

/** Foundry's `ApplicationV2`, as far as a form without a template needs it. */
declare class FoundryApplication {
  static DEFAULT_OPTIONS: object;
  _canRender(options: object): boolean | void;
  _renderHTML(context: object, options: object): Promise<HTMLElement>;
  _replaceHTML(result: HTMLElement, content: HTMLElement, options: object): void;
}
declare const foundry: { applications: { api: { ApplicationV2: typeof FoundryApplication } } };

declare const game: {
  version: string;
  world: { id: string };
  system: { version: string };
  modules: Map<string, { version: string }>;
  user: FoundryUser;
  users: Iterable<FoundryUser>;
  actors: Iterable<FoundryActor> & { get(id: string): FoundryActor | undefined };
  items: { fromCompendium(item: FoundryDocument, options: { clearOwnership: boolean }): Record<string, unknown> };
  packs: Iterable<FoundryPack> & { get(id: string): FoundryPack | undefined };
  /** All of the world's messages, sorted by time when the page loads. */
  messages: Iterable<FoundryChatMessage>;
  settings: {
    register(
      namespace: string,
      key: string,
      setting: { scope: 'client' | 'world'; config: boolean; type: ObjectConstructor | ArrayConstructor; default: object },
    ): void;
    /** `restricted` leaves it to those who may change settings. */
    registerMenu(
      namespace: string,
      key: string,
      menu: { name: string; label: string; hint: string; icon: string; type: typeof FoundryApplication; restricted: boolean },
    ): void;
    get(namespace: string, key: string): unknown;
    set(namespace: string, key: string, value: object): Promise<unknown>;
  };
  /** A socket.io client. */
  socket: { connected: boolean; io: { on(event: 'reconnect', run: () => void): void } };
};
