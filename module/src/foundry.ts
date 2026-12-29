import { type ActionEvent, type Command, type CommandArgs, type CommandData, type Fight, LIMITS, MODULE_ID, type RollData, type RollLacks, type RollSpec } from '@dungeon/shared';
import { claimedAction, watchActions } from './actions';
import { applyDamage, giveReward, heal, playerCharacter, readCharacters, rest, setCondition, setExhaustion } from './actors';
import { type RollRequest, answerOf, cardContent, renderRollCard, requestOf, rollFor } from './cards';
import { type ChatLogEntry, isTyped, toChatHtml } from './chat';
import { removeMonsters } from './cleanup';
import { endCombat, nextTurn, passDefeated, startCombat } from './combat';
import { describe, paginate } from './compendium-text';
import { findCreature, kindOf, named, readFight } from './creatures';
import { rollForCreature, useItem } from './items';
import { type Library, createLibrary } from './library';
import { rollTable } from './tables';
import { Rejection } from './rejection';
import { rollData } from './rolls';
import { activateScene, createCompanion, moveToken, readSceneWithLabels, revealDoor, revealLabel, spawn, unlockDoor } from './scenes';
import { readQuietSeconds, readUnticked } from './settings';

/** The commands that change the sheet of a creature. */
export type CharacterCommand = Extract<Command, { name: 'apply_damage' | 'heal' | 'set_condition' | 'set_exhaustion' | 'give_reward' | 'rest' }>;

type ReadCommand = Extract<Command, { name: 'read_scene' | 'read_creature' }>;
/** The commands of scenes, fights and those the DM plays. */
type TableCommand = Extract<
  Command,
  { name: 'activate_scene' | 'reveal_door' | 'unlock_door' | 'reveal_label' | 'spawn' | 'create_companion' | 'move_token' | 'start_combat' | 'next_turn' | 'end_combat' | 'remove_monsters' | 'use_item' | 'roll_for' }
>;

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
  /** Posts the card, unless it is there already. */
  postRollRequest(args: CommandArgs<'post_roll_request'>): Promise<CommandData<'post_roll_request'>>;
  /** Reminds those asked, unless that was done or they have rolled. */
  remindRoll(args: CommandArgs<'remind_roll'>): Promise<CommandData<'remind_roll'>>;
  closeRollRequest(args: CommandArgs<'close_roll_request'>): Promise<CommandData<'close_roll_request'>>;
  /** Rolls, unless a roll with this id was shown before. */
  rollDice(id: string, args: CommandArgs<'roll_dice'>): Promise<CommandData<'roll_dice'>>;
  /** Unseen. */
  rollTable(args: CommandArgs<'roll_table'>): Promise<CommandData<'roll_table'>>;
  readCharacters(): CommandData<'read_characters'>;
  changeCharacter(command: CharacterCommand): Promise<CommandData<CharacterCommand['name']>>;
  library: Pick<Library, 'list' | 'search' | 'read'>;
  table: {
    read(command: ReadCommand): Promise<CommandData<ReadCommand['name']>>;
    run(command: TableCommand): Promise<CommandData<TableCommand['name']>>;
  };
  /** How long the DM is to wait for a player who acts in Foundry. */
  quietSeconds(): number;
  /** The fight that is under way. */
  fight(): Fight | null;
  /** The names of those the DM plays as members of the party. */
  companions(): string[];
  /** What people did on the map and the service does not have yet. What they did in the chat is in the chat log. */
  waitingActions(): ActionEvent[];
  actionReceived(id: string): void;
}

/** The rolls of a message by a player, whose client wrote them: they can hold anything. What is no roll gives none. */
function claimedRolls({ rolls }: FoundryChatMessage): RollData[] {
  try {
    return rolls.map(rollData);
  } catch {
    return [];
  }
}

/** Null for a message that cannot be read. One of them must not hold up the others. */
function logEntry(message: FoundryChatMessage): ChatLogEntry | null {
  try {
    const { id, author, alias, speaker, content, whisper, type, style, rolls, sound } = message;
    const answers = answerOf(message);
    return {
      id,
      author,
      alias,
      actorId: speaker.actor,
      actorOwnedByAuthor: !!author && !!speaker.actor && (game.actors.get(speaker.actor)?.testUserPermission(author, 'OWNER') ?? false),
      content,
      whisper,
      typed: isTyped({ type, style, whisper, rolls: rolls.length, sound }, CONFIG.sounds.notification),
      answers,
      rolls: answers ? claimedRolls(message) : [],
      // Only when asked for: the log is long, and most of it was handled.
      get action() {
        return claimedAction(message, game.user.id);
      },
    };
  } catch {
    return null;
  }
}

const dmMessage = (message: { flags: FoundryFlags }, key: string) => message.flags[MODULE_ID]?.[key];
const ownMessages = () => [...game.messages].filter(({ author }) => author?.id === game.user.id);

/** What a roll is called on the card, in the language of this client. */
function rollName(roll: RollSpec, actor: FoundryActor | undefined): string {
  const { abilities, skills } = CONFIG.DND5E;
  const ability = (key: string) => abilities[key]?.label ?? key;
  switch (roll.kind) {
    case 'initiative':
      return 'Initiative';
    case 'attack':
      return `Attack with ${actor?.items.get(roll.item)?.name ?? 'the weapon'}${roll.mode ? ` (${CONFIG.DND5E.attackModes?.[roll.mode]?.label ?? roll.mode})` : ''}`;
    case 'damage':
      return `${roll.critical ? 'Critical damage' : 'Damage'} of ${actor?.items.get(roll.item)?.name ?? 'the weapon'}`;
    case 'check':
      return `${ability(roll.ability)} check`;
    case 'save':
      return `${ability(roll.ability)} saving throw`;
    case 'skill':
      return `${skills[roll.skill]?.label ?? roll.skill}${roll.ability ? ` (${ability(roll.ability)})` : ''} check`;
    case 'tool':
      return `Tool check (${roll.tool}, ${ability(roll.ability)})`;
    case 'death':
      return 'Death saving throw';
    case 'dice':
      return roll.formula;
  }
}

async function postRollRequest({ requestId, actorId, roll, advantage, bonus, reason, to }: CommandArgs<'post_roll_request'>) {
  const actor = playerCharacter(game.actors, actorId);
  const posted = ownMessages().map(requestOf).find((request) => request?.id === requestId);
  if (posted) return { name: actor.name, asked: posted.asked };

  const owners = [...game.users].filter((user) => (to === undefined ? !user.isGM : user.id === to) && actor.testUserPermission(user, 'OWNER'));
  if (!owners.length) throw new Rejection('The player this is private to does not own that character');
  if (roll.kind === 'tool' && !Object.hasOwn(CONFIG.DND5E.tools, roll.tool)) {
    throw new Rejection(`There is no such tool. The tools are ${Object.keys(CONFIG.DND5E.tools).join(', ')}`);
  }
  if (roll.kind === 'death') {
    // dnd5e would refuse the player's click with a warning only the player sees.
    const { hp, death } = actor.system.attributes;
    if (hp.value > 0 || death.success >= 3 || death.failure >= 3) throw new Rejection('That character makes no death saving throws now');
  }
  const asked = owners.map(({ id }) => id);
  const request: RollRequest = { id: requestId, actorId, roll, advantage, ...(bonus && { bonus }), asked, private: to !== undefined };
  const message = await ChatMessage.implementation.create({
    content: cardContent({ name: actor.name, what: rollName(roll, actor), advantage, bonus, reason }),
    speaker: { alias: game.user.name },
    whisper: to === undefined ? [] : [to],
    flags: { [MODULE_ID]: { rollRequest: request } },
  });
  if (!message) throw new Error('Foundry did not create the roll request');
  return { name: actor.name, asked };
}

/** Why a roll on the sheet did not count, for the player. */
const NOT_COUNTED: Record<RollLacks, string> = {
  advantage: 'it was made without the advantage that the card gives',
  disadvantage: 'it was made without the disadvantage that the card gives',
  bonus: 'the bonus that the card gives cannot be found in it',
  critical: 'the hit was critical, and it was not rolled as critical damage',
  'not-critical': 'it was rolled as critical damage, and the hit was not critical',
  ability: 'the card asks for another ability than the sheet uses',
  mode: 'the card asks for the weapon to be used in another way',
  slot: 'the card counts the higher spell slot, which the sheet may not',
};

/** The card names the way to use a weapon, which the window of the sheet lets the player choose. */
function howNot(because: RollLacks, roll: RollSpec): string {
  const mode = because === 'mode' && (roll.kind === 'attack' || roll.kind === 'damage') ? roll.mode : undefined;
  const label = mode && CONFIG.DND5E.attackModes?.[mode]?.label;
  return label ? `the card asks for ${label}. Choose that as the attack mode in the window that opens when you roll` : NOT_COUNTED[because];
}

async function remindRoll({ requestId, because, miss }: CommandArgs<'remind_roll'>) {
  const own = ownMessages();
  const card = own.find((message) => requestOf(message)?.id === requestId);
  const request = card && requestOf(card);
  if (!request || request.closed || own.some((message) => dmMessage(message, 'rollReminder') === requestId && (!because || (dmMessage(message, 'because') === because && dmMessage(message, 'miss') === miss)))) return { posted: false };
  // The roll may be on its way to the service.
  const rolled = [...game.messages].some((message) => !!message.author && request.asked.includes(message.author.id) && answerOf(message) === requestId);
  if (rolled) return { posted: false };
  const actor = game.actors.get(request.actorId);
  const name = actor?.name ?? 'Your character';
  const message = await ChatMessage.implementation.create({
    content: toChatHtml(`${name}: a roll is still waiting for you (${rollName(request.roll, actor)}). ${because ? `The roll on the sheet does not count: ${howNot(because, request.roll)}. ` : ''}Press the Roll button on the card to go on.`),
    speaker: { alias: game.user.name },
    whisper: card.whisper,
    flags: { [MODULE_ID]: { rollReminder: requestId, ...(because && { because, miss }) } },
  });
  if (!message) throw new Error('Foundry did not create the reminder');
  return { posted: true };
}

async function rollDice(id: string, { formula, show }: CommandArgs<'roll_dice'>) {
  const [shown] = ownMessages().find((message) => dmMessage(message, 'dice') === id)?.rolls ?? [];
  if (shown) return { roll: rollData(shown) };
  // Not dnd5e's own attack and damage rolls: those change the weapon, which players are sent.
  const roll = await new Roll(formula).evaluate({ allowInteractive: false });
  if (show) {
    const message = await roll.toMessage(
      { speaker: { alias: game.user.name }, flavor: toChatHtml(show.label), ...(show.to && { whisper: [show.to] }), flags: { [MODULE_ID]: { dice: id } } },
      { rollMode: show.to ? 'gmroll' : 'publicroll' },
    );
    if (!message) throw new Error('Foundry did not show the roll');
  }
  return { roll: rollData(roll) };
}

/** The sheet of a creature, with what it can use and how often. */
function readCreature({ creatureId, page }: CommandArgs<'read_creature'>): CommandData<'read_creature'> {
  const { actor, name, kind } = findCreature(creatureId);
  const slots = Object.values(actor.system.spells ?? {}).filter(({ max }) => max > 0).map(({ level, value, max }) => `level ${level}: ${value} of ${max}`);
  const usable = [...actor.items].flatMap(({ name: item, system }) => {
    const can = [...(system.activities ?? [])].map((activity) => `${activity.name} (${activity.type})`);
    if (!can.length) return [];
    const { uses, quantity } = system;
    const left = uses?.max ? [`${uses.value ?? 0} of ${uses.max} uses left`] : [];
    return [`- ${item}: ${[can.join(', '), ...left, ...(quantity !== undefined && quantity !== 1 ? [`${quantity} of them`] : [])].join('; ')}`];
  });
  const front = [...(usable.length ? ['Can use, with use_item:', ...usable] : []), ...(slots.length ? [`Spell slots left: ${slots.join(', ')}`] : [])].join('\n');
  const { pages } = paginate([{ name: null, text: front }, ...describe(actor as unknown as FoundryDocument, 'Actor', '')], LIMITS.pageText);
  const text = pages[page - 1];
  if (text === undefined) throw new Rejection(`That sheet has ${pages.length} pages`);
  return { name: named(name), kind, text, page, pages: pages.length };
}

/** Foundry as this client sees it. Use it once the game is ready. `changed` is called when the service may need to hear of something. */
export function currentFoundry(changed: () => void = () => {}): Foundry {
  const library = createLibrary({ packs: () => game.packs, unticked: readUnticked });
  Hooks.on('updateCompendium', ({ collection }) => library.changed(collection));
  const actions = watchActions(game.user.id, changed);
  for (const name of ['createCombat', 'deleteCombat', 'createCombatant', 'updateCombatant', 'deleteCombatant', 'createActiveEffect', 'deleteActiveEffect', 'createSetting', 'updateSetting'] as const) Hooks.on(name, changed);
  Hooks.on('updateActor', changed);
  Hooks.on('updateCombat', () => {
    changed();
    passDefeated().catch((error: unknown) => console.error(`${MODULE_ID} | could not pass over a defeated fighter`, error));
  });

  /** The data of an item for a character, with what is in it if it is a container. */
  async function itemData(entry: string, quantity: number) {
    const item = await library.item(entry);
    const data = await Item.implementation.createWithContents([item], {
      transformFirst: (first) => {
        const made = game.items.fromCompendium(first, { clearOwnership: false });
        return { ...made, system: { ...(made.system as object), quantity } };
      },
    });
    return { name: item.name ?? '', data };
  }

  return {
    worldId: game.world.id,
    userId: game.user.id,
    versions: {
      foundry: game.version,
      system: game.system.version,
      module: game.modules.get(MODULE_ID)?.version ?? '',
    },
    connected: () => game.socket.connected,
    chatLog: () => [...game.messages].map(logEntry).filter((entry) => entry !== null),
    async postChat(text, to) {
      const message = await ChatMessage.implementation.create({
        content: toChatHtml(text),
        speaker: { alias: game.user.name },
        whisper: to,
      });
      if (!message) throw new Error('Foundry did not create the message');
      return message.id;
    },
    postRollRequest,
    remindRoll,
    async closeRollRequest({ requestId, outcome }) {
      const card = ownMessages().find((message) => requestOf(message)?.id === requestId);
      await card?.update({ [`flags.${MODULE_ID}.rollRequest.closed`]: outcome });
      return { found: !!card };
    },
    rollDice,
    rollTable: (args) => rollTable(args, library),
    readCharacters: () => readCharacters(game.actors, game.users),
    async changeCharacter({ name, args }) {
      const found = findCreature(args.actorId);
      const { actor } = found;
      switch (name) {
        case 'apply_damage':
          return applyDamage(found, args.parts, args.magical, args.critical);
        case 'heal':
          return heal(found, args.amount, args.temporary);
        case 'set_condition':
          return setCondition(actor, args.condition, args.active);
        case 'set_exhaustion':
          return setExhaustion(actor, args.level);
        case 'rest':
          return rest(found, args.length);
        case 'give_reward':
          if (found.kind === 'other') throw new Rejection(`${found.name} is not of the party`);
          return giveReward(actor, args, { xpInUse: game.settings.get('dnd5e', 'levelingMode') !== 'noxp', itemData });
      }
    },
    library,
    table: {
      read: async (command) => (command.name === 'read_scene' ? readSceneWithLabels(library) : readCreature(command.args)),
       
      run: async ({ id, name, args }) => {
        switch (name) {
          case 'activate_scene':
            return activateScene(args, library);
          case 'reveal_door':
            return revealDoor(args);
          case 'unlock_door':
            return unlockDoor(args);
          case 'reveal_label':
            return revealLabel(args, library);
          case 'spawn':
            return spawn(id, args, library);
          case 'create_companion':
            return createCompanion(id, args, library);
          case 'move_token':
            return moveToken(args);
          case 'start_combat':
            return startCombat(id, args);
          case 'next_turn':
            return nextTurn(args);
          case 'end_combat':
            return endCombat(args);
          case 'remove_monsters':
            return removeMonsters(args);
          case 'use_item':
            return useItem(args);
          case 'roll_for':
            return rollForCreature(args);
        }
      },
    },
    quietSeconds: readQuietSeconds,
    companions: () => [...game.actors].filter((actor) => kindOf(actor) === 'companion').slice(0, LIMITS.creatures).map(({ name }) => named(name)),
    fight() {
      try {
        return readFight();
      } catch {
        // A fight that somebody broke must not hold up the chat.
        return null;
      }
    },
    waitingActions: actions.waiting,
    actionReceived: actions.received,
  };
}

/** Puts the button on the roll cards of this client's user. Call it for every message that is drawn. */
export function drawRollCard(message: FoundryChatMessage, html: HTMLElement) {
  renderRollCard(message, html, {
    userId: game.user.id,
    answered: (id) => [...game.messages].some((other) => other.author?.id === game.user.id && answerOf(other) === id),
    async roll(request, dmUserId) {
      const actor = game.actors.get(request.actorId);
      if (!actor) return false;
      return rollFor(actor, request, dmUserId, (formula, { data, rollMode }) =>
        new Roll(formula).toMessage({ ...data, speaker: ChatMessage.implementation.getSpeaker({ actor }) }, { rollMode }),
      );
    },
  });
}
