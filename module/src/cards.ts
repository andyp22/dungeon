import { type CommandArgs, MODULE_ID, type RollSpec } from '@dungeon/shared';
import { toChatHtml } from './chat';

/**
 * Asking a player for a roll. The DM's client posts a card that holds the request in a flag. Every
 * client runs this module, and that of the player who is asked puts a button on the card. The roll
 * is an ordinary chat message by the player that names the request in a flag, and the DM's client
 * passes it on. The card holds no difficulty, as every player could read it there.
 */
export interface RollRequest {
  id: string;
  actorId: string;
  roll: RollSpec;
  advantage: CommandArgs<'post_roll_request'>['advantage'];
  bonus?: string | undefined;
  /** User ids. */
  asked: string[];
  /** Only the DM may see the roll. */
  private: boolean;
  /** Set once the roll is made or no longer waited for. */
  closed?: 'rolled' | 'withdrawn';
}

interface CardMessage {
  id: string;
  author: { id: string; isGM: boolean } | null;
  flags: FoundryFlags;
}

/** The request a chat message makes, or null. Only a Game Master can make one. */
export const requestOf = ({ author, flags }: Pick<CardMessage, 'author' | 'flags'>): RollRequest | null =>
  (author?.isGM && (flags[MODULE_ID]?.rollRequest as RollRequest | undefined)) || null;

/** The request a chat message says it answers. Its author claims so. */
export const answerOf = ({ flags }: Pick<CardMessage, 'flags'>): string | null => {
  const id = flags[MODULE_ID]?.rollResult;
  return typeof id === 'string' ? id : null;
};

/** The HTML of a card. All the texts are plain. */
export function cardContent({ name, what, advantage, bonus, reason }: {
  name: string;
  what: string;
  advantage: RollRequest['advantage'];
  bonus?: string | undefined;
  reason?: string | undefined;
}): string {
  const how = [what, ...(advantage === 'normal' ? [] : [`with ${advantage}`]), ...(bonus ? [`+ ${bonus}`] : [])].join(' ');
  return `<p><strong>${toChatHtml(name)}</strong>: ${toChatHtml(how)}</p>${reason ? `<p>${toChatHtml(reason)}</p>` : ''}`;
}

/** The cards whose button was pressed here. Foundry can show one message in several places. */
const rolling = new Set<string>();

/** Completes a card as this client shows it. Call it for every chat message that is drawn. */
export function renderRollCard(
  message: CardMessage,
  html: HTMLElement,
  { userId, answered, roll }: {
    userId: string;
    /** Whether this user has rolled for a request. */
    answered: (id: string) => boolean;
    /** Makes the roll, and says whether there was one. */
    roll: (request: RollRequest, dmUserId: string) => Promise<boolean>;
  },
) {
  const request = requestOf(message);
  const content = html.querySelector('.message-content');
  if (!request || !content || !message.author) return;
  if (request.closed === 'withdrawn') {
    const note = html.ownerDocument.createElement('p');
    note.textContent = 'This roll is no longer needed.';
    content.append(note);
    return;
  }
  if (request.closed || !request.asked.includes(userId) || answered(request.id)) return;

  const dmUserId = message.author.id;
  const button = html.ownerDocument.createElement('button');
  button.type = 'button';
  button.dataset.dungeonRoll = request.id;
  button.textContent = 'Roll';
  button.disabled = rolling.has(request.id);
  button.addEventListener('click', () => {
    if (rolling.has(request.id)) return;
    rolling.add(request.id);
    button.disabled = true;
    const again = () => {
      rolling.delete(request.id);
      button.disabled = false;
    };
    roll(request, dmUserId).then((rolled) => {
      if (!rolled) again();
    }, again);
  });
  content.append(button);
}

/** Rolls for a request, as the player's own `dnd5e` does it, without asking anything more. Checked against 5.2.5. */
export async function rollFor(
  actor: FoundryActor,
  { id, roll, advantage, bonus, private: isPrivate }: RollRequest,
  dmUserId: string,
  rollDice: (formula: string, message: RollMessage) => Promise<unknown>,
): Promise<boolean> {
  const message: RollMessage = {
    // Whatever the player has chosen in the chat box: the DM must be able to rely on who sees it.
    rollMode: isPrivate ? 'gmroll' : 'publicroll',
    data: { ...(isPrivate && { whisper: [dmUserId] }), flags: { [MODULE_ID]: { rollResult: id } } },
  };
  // Left out when not asked for, so that what the sheet says still counts.
  const config = {
    ...(advantage !== 'normal' && { [advantage]: true }),
    ...(bonus && { rolls: [{ parts: [bonus] }] }),
  };
  const dialog = { configure: false };
  const rolled = async (rolls: Promise<unknown[] | null | undefined> | undefined) => !!(await rolls)?.length;
  const using = (itemId: string, activityId: string) => {
    const item = actor.items.get(itemId);
    return { item, activity: item?.system.activities?.get(activityId) };
  };
  switch (roll.kind) {
    case 'skill':
      return rolled(actor.rollSkill({ skill: roll.skill, ...(roll.ability && { ability: roll.ability }), ...config }, dialog, message));
    case 'check':
      return rolled(actor.rollAbilityCheck({ ability: roll.ability, ...config }, dialog, message));
    case 'save':
      return rolled(actor.rollSavingThrow({ ability: roll.ability, ...config }, dialog, message));
    case 'tool':
      return rolled(actor.rollToolCheck({ tool: roll.tool, ability: roll.ability, ...config }, dialog, message));
    case 'death':
      return rolled(actor.rollDeathSave(config, dialog, message));
    case 'initiative': {
      // Not the roll of the combat tracker: the fight is made once everyone has rolled.
      const initiative = actor.getInitiativeRoll(advantage === 'normal' ? {} : { [advantage]: true });
      await initiative?.evaluate({ allowInteractive: false });
      const speaker = ChatMessage.implementation.getSpeaker({ actor });
      return !!(await initiative?.toMessage({ ...message.data, speaker, flavor: 'Initiative' }, { rollMode: message.rollMode }));
    }
    case 'attack': {
      const { activity } = using(roll.item, roll.activity);
      return rolled(activity?.rollAttack?.({ ...(roll.mode && { attackMode: roll.mode }), ...config }, dialog, message));
    }
    case 'damage': {
      const { item, activity } = using(roll.item, roll.activity);
      // The attack has noted there what was shot.
      const last = item?.flags?.dnd5e?.last as Record<string, { ammunition?: string }> | undefined;
      const ammunition = actor.items.get(last?.[roll.activity]?.ammunition ?? '');
      return rolled(activity?.rollDamage?.({
        isCritical: roll.critical, ...(roll.mode && { attackMode: roll.mode }), ...(roll.scaling && { scaling: roll.scaling }), ...(ammunition && { ammunition }), ...config,
      }, dialog, message));
    }
    case 'dice':
      await rollDice(bonus ? `${roll.formula} + ${bonus}` : roll.formula, message);
      return true;
  }
}
