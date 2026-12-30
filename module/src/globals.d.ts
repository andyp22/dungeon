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
  /** Run on every client after the change. */
  on(
    name:
      | 'createCombat' | 'updateCombat' | 'deleteCombat' | 'createCombatant' | 'updateCombatant' | 'deleteCombatant'
      | 'createActiveEffect' | 'deleteActiveEffect' | 'createSetting' | 'updateSetting',
    run: () => void,
  ): number;
  /** `options.dnd5e.hp` holds the hit points as they were, if they changed. */
  on(
    name: 'updateActor',
    run: (actor: FoundryActor, changes: object, options: { dnd5e?: { hp?: { value: number; temp: number | null } } }, userId: string) => void,
  ): number;
  /** Once for each token that has moved. `origin` and `destination` are in pixels. */
  on(name: 'moveToken', run: (token: FoundryToken, movement: { origin: FoundryPoint; destination: FoundryPoint }, operation: object, user: FoundryUser) => void): number;
  callAll(name: 'combatTurn' | 'combatRound', combat: FoundryCombat, update: object, options: object): void;
};

interface FoundryPoint {
  x: number;
  y: number;
}

/** A document's collection. */
type FoundryCollection<Item> = Iterable<Item> & { get(id: string): Item | undefined };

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
  /** `type` is the damage type `dnd5e` has settled on, and `target` what a d20 has to reach, if it knows. */
  options?: { type?: string; isCritical?: boolean; target?: number };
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

interface FoundrySpeaker {
  actor: string | null;
  token?: string | null;
  scene?: string | null;
}

interface FoundryChatMessage {
  id: string;
  /** Null once the user is deleted. */
  author: FoundryUser | null;
  /** The speaker's alias, or the name of the actor or author. */
  alias: string;
  speaker: FoundrySpeaker;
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
    getSpeaker(options: { actor: FoundryActor }): FoundrySpeaker;
  };
};

type RollMethod = (config: object, dialog: { configure: boolean }, message: RollMessage | { create: false }) => Promise<FoundryRoll[] | null | undefined>;

interface FoundryActor {
  id: string;
  name: string;
  type: string;
  flags?: FoundryFlags;
  /** The token of an unlinked token's own actor. */
  token?: FoundryToken | null;
  ownership?: { default?: number };
  _stats?: { compendiumSource?: string | null };
  /** Whether a user who is not a Game Master owns it. */
  hasPlayerOwner: boolean;
  /** The ids of its conditions and other statuses, whatever brings them. */
  statuses: Set<string>;
  items: FoundryCollection<FoundryItem>;
  /** The system's data. Its shape is checked by `characterSchema`. */
  system: DnD5eCharacter;
  testUserPermission(user: FoundryUser, level: 'OWNER'): boolean;
  update(changes: Record<string, unknown>): Promise<unknown>;
  delete(): Promise<unknown>;
  createEmbeddedDocuments(type: 'Item', data: object[], options: { keepId: boolean }): Promise<unknown[]>;
  updateEmbeddedDocuments(type: 'Item', changes: ({ _id: string } & Record<string, unknown>)[]): Promise<unknown[]>;
  /** The data of a new token, as the prototype has it. */
  getTokenDocument(): Promise<{ toObject(): Record<string, unknown> }>;
  toggleStatusEffect(status: string, options: { active: boolean; overlay?: boolean }): Promise<unknown>;
  /** Ends every spell it holds. */
  endConcentration(): Promise<unknown>;
  toObject(): Record<string, unknown>;
  /** Not evaluated, and nothing is changed by it. */
  getInitiativeRoll(options?: { advantage?: boolean; disadvantage?: boolean }): FoundryRoll | null;
  calculateDamage(parts: DamagePart[]): { amount: number; temp: number } | false;
  applyDamage(parts: DamagePart[]): Promise<unknown>;
  /** `dnd5e`: recovers what a rest recovers. */
  longRest(config: { dialog: false; chat: false; newDay: boolean }): Promise<unknown>;
  shortRest(config: { dialog: false; chat: false; autoHD: boolean }): Promise<unknown>;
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
  skills: Record<string, { ability?: string; total: number; passive: number }>;
  /** Those the character is trained in. */
  tools?: Record<string, { ability?: string }>;
  attributes: {
    movement?: { walk?: number | null };
    hp: { value: number; max: number; temp: number | null; effectiveMax: number };
    ac: { value: number | null };
    exhaustion?: number;
    inspiration?: boolean;
    death: { success: number; failure: number };
  };
  details: { level?: number; xp?: { value: number | null }; race: { name: string } | string | null };
  traits: { ci: { value: Set<string> } };
  /** `spell1` to `spell9`, and `pact`. */
  spells?: Record<string, { value: number; max: number; level: number }>;
  currency?: Record<string, number>;
}

interface FoundryItem {
  id: string;
  name: string;
  type: string;
  flags?: FoundryFlags;
  system: {
    quantity?: number;
    equipped?: boolean;
    attuned?: boolean;
    /** Of a class. */
    levels?: number;
    identifier?: string;
    /** Of a subclass: the identifier of its class. */
    classIdentifier?: string;
    /** Of a spell. */
    level?: number;
    activities?: Iterable<DnD5eActivity> & { get(id: string): DnD5eActivity | undefined };
    /** Such as mgc (magical), thr (thrown), ret (returning), rch (reach). */
    properties?: Set<string>;
    uses?: { value: number | null; max: number | null };
    /** Of a weapon. */
    range?: { value: number | null; long: number | null; reach: number | null; units: string | null };
    attackModes?: { value?: string }[];
    damage?: { base?: { denomination?: number | null; steppedDenomination?(): number | null }; versatile?: { denomination?: number | null } };
    ammunitionOptions?: { value: string; item?: FoundryItem }[];
  };
}

/** Something an item can do, in 5.2.5. */
interface DnD5eActivity {
  id: string;
  name: string;
  /** attack, save, heal, damage, utility, check, cast, summon and others. */
  type: string;
  item: FoundryItem;
  canUse: boolean;
  /** What it covers, if it spreads over an area. */
  target?: { template?: { type?: string } };
  /** The lowest natural roll that is a critical hit. */
  criticalThreshold?: number;
  attack?: { type: { value: string } };
  /** What is needed to reach a target. */
  range?: { value: number | null; units: string | null };
  save?: { ability: Set<string>; dc: { value: number | null } };
  damage?: { onSave?: string; parts?: unknown[]; includeBase?: boolean };
  use(
    usage: { create: false; subsequentActions: false; spell?: { slot: string } },
    dialog: { configure: false },
    message: { create: false },
  ): Promise<{ updates: object } | undefined>;
  _prepareUsageConfig(usage: object): DnD5eUsage;
  /** With `returnErrors` it says why an item cannot be used, and changes nothing. */
  _prepareUsageUpdates(usage: DnD5eUsage, options: { returnErrors: true }): Promise<{ message: string }[] | object>;
  /** The parts of the roll to hit. */
  getAttackData(options: { ammunition?: string; attackMode?: string }): { parts: string[]; data: object };
  /** The rolls for damage or healing. */
  getDamageConfig(options: { ammunition?: FoundryItem; attackMode?: string; scaling?: number }): {
    rolls: { parts: string[]; data: object; options: { type?: string; properties?: string[] } }[];
    critical?: { allow?: boolean; bonusDamage?: string };
  };
  rollAttack?: RollMethod;
  rollDamage?: RollMethod;
}
interface DnD5eUsage {
  scaling?: number | false;
  spell?: { slot?: string };
}

interface FoundryToken {
  id: string;
  name: string;
  actorId: string | null;
  /** Whether it is the actor of the world itself and not a copy. */
  actorLink: boolean;
  /** For an unlinked token a copy with the token's own changes. The same object as long as the token lives. */
  actor: FoundryActor | null;
  parent: FoundryScene;
  /** In squares. */
  width: number;
  height: number;
  hidden: boolean;
  /** -2 secret, -1 hostile, 0 neutral, 1 friendly. */
  disposition: number;
  flags?: FoundryFlags;
  /** Where it stands. `x` and `y` of the token itself follow the animation. */
  _source: FoundryPoint;
  move: (waypoints: FoundryPoint[], options: { showRuler: boolean }) => Promise<boolean>;
  update(changes: object): Promise<unknown>;
}

interface FoundryWall {
  id: string;
  /** From and to, in pixels: x, y, x, y. */
  c: number[];
  /** `CONST.WALL_DOOR_TYPES`: 0 a wall, 1 a door, 2 a secret door. Only a Game Master sees and opens a secret one. */
  door: number;
  /** `CONST.WALL_DOOR_STATES`: 0 closed, 1 open, 2 locked. */
  ds: number;
  update(changes: { door: number } | { ds: number }): Promise<unknown>;
  toObject(): Record<string, unknown>;
}

interface FoundryScene {
  id: string;
  name: string;
  active: boolean;
  flags?: FoundryFlags;
  _stats?: { compendiumSource?: string | null };
  tokens: FoundryCollection<FoundryToken>;
  walls: FoundryCollection<FoundryWall>;
  drawings: FoundryCollection<{ id: string }>;
  /** In pixels. The map lies inside the padding. */
  dimensions: { sceneX: number; sceneY: number; sceneWidth: number; sceneHeight: number };
  grid: {
    size: number;
    /** Feet, as a rule. */
    distance: number;
    isHexagonal: boolean;
    getOffset(point: FoundryPoint): { i: number; j: number };
    getTopLeftPoint(offset: { i: number; j: number }): FoundryPoint;
    /** In `units`, along straight lines between the spaces. */
    measurePath(waypoints: { i: number; j: number }[]): { distance: number };
    units?: string;
  };
  activate(): Promise<unknown>;
  createEmbeddedDocuments(type: 'Token', data: object[], options: { keepId: true }): Promise<FoundryToken[]>;
  createEmbeddedDocuments(type: 'Drawing', data: object[], options: { keepId: true }): Promise<unknown[]>;
  createEmbeddedDocuments(type: 'Wall', data: object[]): Promise<unknown[]>;
  deleteEmbeddedDocuments(type: 'Token' | 'Wall', ids: string[]): Promise<unknown[]>;
}

interface FoundryCombatant {
  id: string;
  name: string;
  initiative: number | null;
  /** By hand, or because its actor is dead. */
  isDefeated: boolean;
  token: FoundryToken | null;
  actor: FoundryActor | null;
}

interface FoundryCombat {
  id: string;
  active: boolean;
  started: boolean;
  round: number;
  turn: number | null;
  /** In the order of initiative. */
  turns: FoundryCombatant[];
  combatant: FoundryCombatant | null | undefined;
  flags?: FoundryFlags;
  startCombat(): Promise<unknown>;
  getTimeDelta(fromRound: number, fromTurn: number | null, toRound: number, toTurn: number | null): number;
  update(changes: { round: number; turn: number }, options: { direction: 1; worldTime: { delta: number } }): Promise<unknown>;
  delete(): Promise<unknown>;
}

declare const Combat: { implementation: { create(data: object): Promise<FoundryCombat | undefined> } };
declare const Actor: { implementation: { create(data: object[], options?: { keepId: true }): Promise<FoundryActor[]> } };
declare const Scene: { implementation: { create(data: object): Promise<FoundryScene | undefined> } };
declare const canvas: { ready: boolean; scene: { id: string } | null };

/** One entry of a compendium's index, which every client has. */
interface FoundryIndexEntry {
  _id: string;
  name: string;
  /** Left out for documents without types. */
  type?: string;
  /** Only once `getIndex` has asked for it. */
  system?: { source?: { rules?: string }; details?: { cr?: number | null } };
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
  /** Of the scene that this client draws. */
  Canvas: { polygonBackends: Record<'move' | 'sight', { testCollision(from: FoundryPoint, to: FoundryPoint, options: { type: 'move' | 'sight'; mode: 'any' }): boolean }> };
  /** Making one changes nothing. */
  Dice: {
    D20Roll: new (formula: string, data: object, options: { advantage: boolean; disadvantage: boolean; criticalSuccess?: number }) => FoundryRoll;
    DamageRoll: new (
      formula: string,
      data: object,
      options: { type?: string; properties?: string[]; isCritical: boolean; critical: { multiplyNumeric: boolean; powerfulCritical: boolean; bonusDamage?: string } },
    ) => FoundryRoll;
  };
  sounds: { notification: string };
  /** The system's actor, which works out its numbers as it is made. Nothing is saved by making one. */
  Actor: { documentClass: new (data: object) => FoundryDocument };
  DND5E: {
    abilities: Record<string, { label: string }>;
    skills: Record<string, { label: string }>;
    tools: Record<string, { ability?: string }>;
    attackModes?: Record<string, { label: string }>;
  };
};

/** Foundry's `ApplicationV2`, as far as a form without a template needs it. */
declare class FoundryApplication {
  static DEFAULT_OPTIONS: object;
  _canRender(options: object): boolean | void;
  _renderHTML(context: object, options: object): Promise<HTMLElement>;
  _replaceHTML(result: HTMLElement, content: HTMLElement, options: object): void;
}
/** Cleans and checks a number, and makes the input for it: a slider if it has a step. */
declare class FoundryNumberField {
  constructor(options: { required: boolean; nullable: boolean; min: number; max: number });
}
declare const foundry: { applications: { api: { ApplicationV2: typeof FoundryApplication } }; data: { fields: { NumberField: typeof FoundryNumberField } }; utils: { randomID(): string } };

declare const game: {
  version: string;
  world: { id: string };
  system: { version: string };
  modules: Map<string, { version: string }>;
  user: FoundryUser;
  users: Iterable<FoundryUser>;
  actors: FoundryCollection<FoundryActor> & { fromCompendium(actor: FoundryDocument): Record<string, unknown> };
  scenes: FoundryCollection<FoundryScene> & { active: FoundryScene | null | undefined; fromCompendium(scene: FoundryDocument): Record<string, unknown> };
  combats: Iterable<FoundryCombat>;
  items: { fromCompendium(item: FoundryDocument, options: { clearOwnership: boolean }): Record<string, unknown> };
  packs: Iterable<FoundryPack> & { get(id: string): FoundryPack | undefined };
  /** All of the world's messages, sorted by time when the page loads. */
  messages: Iterable<FoundryChatMessage>;
  settings: {
    register(
      namespace: string,
      key: string,
      setting: { scope: 'client' | 'world'; config: boolean; type: ObjectConstructor | ArrayConstructor | FoundryNumberField; default: object | number; name?: string; hint?: string },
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
  paused: boolean;
  togglePause(pause: boolean, options: { broadcast: boolean }): boolean;
  /** A socket.io client. */
  socket: { connected: boolean; io: { on(event: 'reconnect', run: () => void): void } };
};
