import type { DoneAction, Exchange, Step } from '../db/store';

type Aimed = Extract<DoneAction['action'], { kind: 'use' | 'roll' }>;
/** Something done that can still lead to damage or healing. */
interface Open {
  item: string | null;
  /** Used, and not rolled to hit with so far. */
  used: boolean;
}

/** Whether an attack is known to miss. What a monster really has can be better, so a hit is never certain. */
function missed({ rolls: [roll], targets }: Extract<Aimed, { kind: 'roll' }>): boolean {
  const natural = roll?.dice[0]?.faces === 20 ? roll.dice[0].results.find(({ active }) => active)?.result : undefined;
  if (!roll || natural === 20) return false;
  return natural === 1 || (targets.length > 0 && targets.every(({ ac }) => ac !== null && roll.total < ac));
}

const aimedAt = (action: Aimed, target: string) => !action.targets.some(({ id }) => id !== null) || action.targets.some(({ id }) => id === target);
const about = (step: Step) => (step.input as { character?: { id?: string } }).character?.id;
/** The one who rolled plain dice on a card. The DM asks for damage with these. */
const roller = (step: Step) =>
  step.name === 'request_roll' && (step.input as { roll?: { kind?: string } }).roll?.kind === 'dice' && (step.result as { rolled?: boolean } | null)?.rolled === true ? about(step) : undefined;

/**
 * What was applied already of hits whose damage was rolled twice: with a card of the DM and with the
 * sheet. `turns` are those of the last rounds in order, and the last of them is the one being played.
 *
 * Every damage roll belongs to an attack or a use before it. One on the sheet for which there is
 * none left, after a card was rolled, is taken for the hit of that card, and the other way round.
 * With a card nobody knows which attack it was for, so it stands for all before it. That can ask
 * about a real second hit, and never lets a repeated one through.
 */
export function rolledTwice(turns: Exchange[], tool: 'apply_damage' | 'heal', target?: string): { steps: Step[]; actions: DoneAction[] } {
  const kind = tool === 'heal' ? 'healing' : 'damage';
  const steps = new Set<Step>();
  const actions: DoneAction[] = [];
  const actors = new Set(turns.flatMap((turn) => [...turn.actions.map(({ creatureId }) => creatureId), ...turn.steps.flatMap((step) => roller(step) ?? [])]));

  for (const actor of actors) {
    let forSheet: Open[] = [];
    let forCard: Open[] = [];
    let carded = false;
    let onSheet = false;
    /** The cards with what was applied after them, and what was applied after the sheet was last used. */
    const sinceCard: Step[] = [];
    let sinceSheet: Step[] = [];
    let repeats: DoneAction[] = [];
    let cardRepeats = false;

    for (const turn of turns) {
      repeats = [];
      cardRepeats = false;
      for (const done of turn.actions) {
        const { action } = done;
        if (done.creatureId !== actor || (action.kind !== 'use' && action.kind !== 'roll')) continue;
        const same = (open: Open) => open.item === null || action.item === null || open.item === action.item;
        const without = (list: Open[], which: (open: Open) => boolean) => {
          const index = list.findIndex(which);
          return index < 0 ? list : list.toSpliced(index, 1);
        };
        if (action.kind === 'use' || action.roll === 'attack') {
          const used = action.kind === 'use';
          const add = (list: Open[]) => [
            ...(used ? list : without(list, (open) => open.used && same(open))),
            ...(used || !missed(action) ? [{ item: action.item, used }] : []),
          ];
          forSheet = add(forSheet);
          forCard = add(forCard);
        } else if (action.roll === kind) {
          if (carded && !forSheet.some(same)) repeats.push(done);
          else sinceSheet = [];
          onSheet = true;
          forSheet = without(forSheet, same);
          forCard = without(forCard, same);
        }
      }
      for (const step of turn.steps) {
        if (roller(step) === actor) {
          cardRepeats ||= onSheet && !forCard.length;
          carded = true;
          sinceCard.push(step);
          forSheet = [];
          forCard = forCard.slice(1);
        } else if (step.name === tool) {
          if (carded) sinceCard.push(step);
          if (onSheet) sinceSheet.push(step);
        }
      }
    }

    const mine = repeats.filter(({ action }) => target === undefined || aimedAt(action as Aimed, target));
    if (mine.length && sinceCard.some(({ name }) => name === tool)) {
      actions.push(...mine);
      for (const step of sinceCard) steps.add(step);
    }
    if (cardRepeats) for (const step of sinceSheet) if (target === undefined || about(step) === target) steps.add(step);
  }
  return { steps: [...steps], actions };
}
