import { ABILITIES, type CommandArgs, type CommandData, type RollData } from '@dungeon/shared';
import { type Found, activeScene, findCreature, kindOf, named, placeOf, squares } from './creatures';
import { Rejection } from './rejection';
import { rollData, rollUnseen } from './rolls';
import { drawn } from './scenes';

/** Checked against `dnd5e` 5.2.5. What the others do, such as summoning, needs somebody at the screen. */
const USABLE = new Set(['attack', 'save', 'heal', 'damage', 'utility', 'check']);

type Advantage = CommandArgs<'use_item'>['advantage'];
type Mode = NonNullable<CommandArgs<'use_item'>['mode']>;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const list = (names: string[]) => names.slice(0, 60).join(', ') || 'nothing';

function findItem({ actor, name }: Found, wanted: string): { item: FoundryItem; activities: DnD5eActivity[] } {
  const usable = [...actor.items].filter(({ system }) => [...(system.activities ?? [])].length);
  const item = usable.find(({ id }) => id === wanted) ?? usable.find((candidate) => same(candidate.name, wanted));
  if (!item) throw new Rejection(`${name} has nothing to use called ${wanted}. There is: ${list(usable.map((candidate) => candidate.name))}`);
  return { item, activities: [...(item.system.activities ?? [])] };
}

function findActivity(item: FoundryItem, activities: DnD5eActivity[], wanted: string | undefined): DnD5eActivity {
  const activity =
    wanted === undefined
      ? (activities.find(({ type }) => type === 'attack') ?? activities[0])
      : (activities.find(({ id }) => id === wanted) ?? activities.find(({ name }) => same(name, wanted)) ?? activities.find(({ type }) => same(type, wanted)));
  if (!activity) throw new Rejection(`${item.name} cannot do that. It can: ${list(activities.map(({ name, type }) => `${name} (${type})`))}`);
  if (!USABLE.has(activity.type)) {
    throw new Rejection(`${named(activity.name)} is a ${activity.type}, which has to be done by hand. Do what follows from it with your other tools`);
  }
  if (!activity.canUse) throw new Rejection(`${item.name} cannot be used now`);
  return activity;
}

/**
 * How far apart two tokens are, from edge to edge, with a diagonal counted as one square. Who stands in
 * the next square is beside you however large the squares are, or no sword would reach on a map of 10 feet a square.
 */
function feetBetween(a: FoundryToken | null, b: FoundryToken | null): number | null {
  if (!a || !b || a.parent.id !== b.parent.id) return null;
  const [one, other] = [placeOf(a), placeOf(b)];
  const gap = (from: number, wide: number, to: number, otherWide: number) => Math.max(0, to - (from + wide) + 1, from - (to + otherWide) + 1);
  const away = Math.max(gap(one.col, a.width, other.col, b.width), gap(one.row, a.height, other.row, b.height));
  const { distance } = a.parent.grid;
  return away && (away - 1) * distance + Math.min(5, distance);
}

interface Reach {
  /** In feet. Null if nothing is known of it. */
  normal: number | null;
  long: number | null;
}
function reachOf(item: FoundryItem, activity: DnD5eActivity, mode: string | undefined): Reach {
  const { range, properties } = item.system;
  if (item.type === 'weapon' && activity.type === 'attack' && range) {
    if (range.units !== null && range.units !== 'ft') return { normal: null, long: null };
    if (mode?.startsWith('thrown') || mode === 'ranged' || activity.attack?.type.value === 'ranged') return { normal: range.value, long: range.long };
    return { normal: range.reach ?? (properties?.has('rch') ? 10 : 5), long: null };
  }
  if (activity.range?.units === 'touch') return { normal: 5, long: null };
  return { normal: activity.range?.units === 'ft' ? activity.range.value : null, long: null };
}

/** Just inside the corners, so that a wall along an edge of the square does not count. */
const INSET = 0.1;
/** Whether walls hide all of the target. One corner in sight is enough to aim at it. */
function hidden(from: FoundryToken, to: FoundryToken): boolean {
  const map = squares(from.parent);
  const { size } = from.parent.grid;
  const spot = (token: FoundryToken, across: number, down: number) => {
    const { x, y } = map.point(placeOf(token));
    return { x: x + across * token.width * size, y: y + down * token.height * size };
  };
  const eye = spot(from, 0.5, 0.5);
  const near = INSET;
  const far = 1 - INSET;
  return [[0.5, 0.5], [near, near], [far, near], [near, far], [far, far]].every(([across = 0, down = 0]) =>
    CONFIG.Canvas.polygonBackends.sight.testCollision(eye, spot(to, across, down), { type: 'sight', mode: 'any' }));
}

const withDisadvantage = (advantage: Advantage): Advantage => (advantage === 'advantage' ? 'normal' : 'disadvantage');

/** The ammunition or the thrown weapon that each attack uses up. */
function spentBy(item: FoundryItem, mode: string | undefined, party: boolean): FoundryItem | undefined {
  if (mode?.startsWith('thrown')) return item.system.properties?.has('ret') ? undefined : item;
  const options = (item.system.ammunitionOptions ?? []).flatMap(({ item: ammunition }) => (ammunition ? [ammunition] : []));
  const loaded = options.find(({ system }) => (system.quantity ?? 0) > 0);
  // The rulebook's own monsters often have none on their sheet.
  if (!loaded && (options.length || (party && item.system.properties?.has('amm')))) throw new Rejection(`There is no ammunition left for ${item.name}`);
  return loaded;
}

export async function useItem({ creatureId, item: wantedItem, activity: wantedActivity, targets, slotLevel, mode: wantedMode, advantage, bonus, roll }: CommandArgs<'use_item'>): Promise<CommandData<'use_item'>> {
  const user = findCreature(creatureId);
  const { item, activities } = findItem(user, wantedItem);
  const activity = findActivity(item, activities, wantedActivity);
  const isAttack = activity.type === 'attack';
  const found = targets.map(findCreature);
  if (isAttack && !found.length) throw new Rejection('An attack needs a target');

  const modes = (item.system.attackModes ?? []).map(({ value }) => value);
  if (wantedMode !== undefined && isAttack && !modes.includes(wantedMode)) throw new Rejection(`${item.name} cannot be used that way. It can: ${list(modes.filter((mode) => mode !== undefined))}`);
  // What spreads from a point can reach around a wall.
  if (isAttack || !activity.target?.template?.type) {
    for (const target of found) {
      if (!user.token || !target.token || user.token === target.token || user.token.parent.id !== target.token.parent.id) continue;
      // Walls are known only for the scene that this client has drawn.
      if (user.token.parent.id !== activeScene()?.id) continue;
      await drawn(user.token.parent);
      if (hidden(user.token, target.token)) throw new Rejection(`${user.name} cannot see ${target.name}: a wall is in the way. Move first, or choose another target`);
    }
  }
  const distances = found.map((target) => feetBetween(user.token, target.token));
  const farthest = Math.max(0, ...distances.map((feet) => feet ?? 0));
  let mode = isAttack ? (wantedMode ?? (modes[0] as Mode | undefined)) : undefined;
  // Out of reach, a dagger is thrown.
  if (isAttack && wantedMode === undefined && farthest > (reachOf(item, activity, mode).normal ?? Infinity) && modes.includes('thrown')) mode = 'thrown';
  const { normal, long } = reachOf(item, activity, mode);
  const aimed = found.map((target, i) => {
    const feet = distances[i] ?? null;
    const limit = long ?? normal;
    if (feet !== null && limit !== null && feet > limit) throw new Rejection(`${target.name} is ${feet} feet away, and ${item.name} reaches ${limit}. Move closer first`);
    return { target, feet, advantage: isAttack && feet !== null && normal !== null && feet > normal ? withDisadvantage(advantage) : advantage };
  });

  const isSpell = item.type === 'spell';
  const { level = 0 } = item.system;
  if (slotLevel !== undefined && isSpell && slotLevel < level) throw new Rejection(`${item.name} needs a slot of at least level ${level}`);
  const usage = { create: false as const, subsequentActions: false as const, ...(slotLevel !== undefined && isSpell && level > 0 && { spell: { slot: `spell${slotLevel}` } }) };
  const config = activity._prepareUsageConfig(usage);
  const problems = await activity._prepareUsageUpdates(config, { returnErrors: true });
  if (Array.isArray(problems) && problems.length) throw new Rejection(`${item.name} cannot be used: ${problems.map((problem: { message: string }) => problem.message).join('; ')}`);
  const spent = isAttack ? spentBy(item, mode, kindOf(user.actor) !== 'other') : undefined;

  // From here on something changes.
  if (!(await activity.use(usage, { configure: false }, { create: false }))) throw new Rejection(`Foundry did not let ${user.name} use ${item.name}`);
  // A player's own attack roll takes the ammunition by itself.
  if (spent && roll) await user.actor.updateEmbeddedDocuments('Item', [{ _id: spent.id, 'system.quantity': Math.max(0, (spent.system.quantity ?? 0) - aimed.length) }]);

  const scaling = config.scaling === false || config.scaling === undefined ? 0 : config.scaling;
  const ammunition = spent && spent !== item ? spent : undefined;
  const damageConfig = () => activity.getDamageConfig({ ...(ammunition && { ammunition }), ...(mode && { attackMode: mode }), ...(scaling > 0 && { scaling }) });
  const hasDamage = damageConfig().rolls.some(({ parts }) => parts.length);
  async function rollDamage(isCritical: boolean): Promise<RollData[]> {
    const { rolls, critical } = damageConfig();
    const total: RollData[] = [];
    for (const [i, { parts, data, options }] of rolls.entries()) {
      if (!parts.length) continue;
      total.push(await rollUnseen(new CONFIG.Dice.DamageRoll(parts.join(' + '), data, {
        ...options,
        isCritical: isCritical && critical?.allow !== false,
        critical: {
          multiplyNumeric: game.settings.get('dnd5e', 'criticalDamageModifiers') === true,
          powerfulCritical: game.settings.get('dnd5e', 'criticalDamageMaxDice') === true,
          ...(i === 0 && critical?.bonusDamage && { bonusDamage: critical.bonusDamage }),
        },
      })));
    }
    return total;
  }

  const criticalAt = activity.criticalThreshold ?? 20;
  const attacked: CommandData<'use_item'>['targets'] = [];
  for (const { target, feet, advantage: how } of aimed) {
    const ac = target.actor.system.attributes.ac.value ?? null;
    const has = (...statuses: string[]) => statuses.some((status) => target.actor.statuses.has(status));
    const hitIsCritical = isAttack && feet !== null && feet <= 5 && has('paralyzed', 'unconscious');
    let attack: (typeof attacked)[number]['attack'] = null;
    if (isAttack && roll) {
      // Not `rollAttack`, which writes on the weapon, where players could see it.
      const { parts, data } = activity.getAttackData({ ...(ammunition && { ammunition: ammunition.id }), ...(mode && { attackMode: mode }) });
      const rolled = await rollUnseen(new CONFIG.Dice.D20Roll(['1d20', ...parts, ...(bonus ? [bonus] : [])].join(' + '), data, {
        advantage: how === 'advantage', disadvantage: how === 'disadvantage', criticalSuccess: criticalAt,
      }));
      const natural = rolled.dice[0]?.results.find(({ active }) => active)?.result ?? 10;
      const hit = natural !== 1 && (natural >= criticalAt || ac === null || rolled.total >= ac);
      attack = { roll: rolled, hit, critical: hit && (natural >= criticalAt || hitIsCritical) };
    }
    attacked.push({
      id: target.id, name: target.name, kind: target.kind, ac, feet, advantage: how, hitIsCritical, helpless: has('paralyzed', 'petrified', 'stunned', 'unconscious'), attack,
      damage: attack?.hit && hasDamage ? await rollDamage(attack.critical) : null,
    });
  }

  const { save } = activity;
  const abilities = ABILITIES.filter((ability) => save?.ability.has(ability));
  const onSave = activity.damage?.onSave;
  return {
    name: user.name,
    item: { id: item.id, name: named(item.name) },
    activity: { id: activity.id, name: named(activity.name), type: activity.type },
    others: activities.filter((other) => other !== activity).slice(0, 20).map(({ name }) => named(name)),
    scaling,
    magical: isSpell || !!item.system.properties?.has('mgc') || !!ammunition?.system.properties?.has('mgc'),
    healing: activity.type === 'heal',
    criticalAt: isAttack ? criticalAt : null,
    save: activity.type === 'save' && abilities.length ? { abilities, dc: save?.dc.value ?? 10, onSave: onSave === 'none' || onSave === 'full' ? onSave : 'half' } : null,
    targets: attacked,
    damage: !isAttack && roll && hasDamage ? await rollDamage(false) : null,
    hasDamage,
  };
}

/** Rolls for one the DM plays. A death saving throw is marked on the sheet by `dnd5e`. */
export async function rollForCreature({ creatureId, roll, advantage, bonus }: CommandArgs<'roll_for'>): Promise<CommandData<'roll_for'>> {
  const { actor, name, kind } = findCreature(creatureId);
  if (kind === 'player') throw new Rejection(`${name} is played by a player, who rolls for them`);
  const config = { ...(advantage !== 'normal' && { [advantage]: true }), ...(bonus && { rolls: [{ parts: [bonus] }] }) };
  const [dialog, message] = [{ configure: false }, { create: false as const }];
  const rolls = await (() => {
    switch (roll.kind) {
      case 'save':
        return actor.rollSavingThrow({ ability: roll.ability, ...config }, dialog, message);
      case 'check':
        return actor.rollAbilityCheck({ ability: roll.ability, ...config }, dialog, message);
      case 'skill':
        return actor.rollSkill({ skill: roll.skill, ...(roll.ability && { ability: roll.ability }), ...config }, dialog, message);
      case 'death': {
        const { hp, death } = actor.system.attributes;
        if (kind === 'other' || hp.value > 0 || death.success >= 3 || death.failure >= 3) throw new Rejection(`${name} makes no death saving throws now`);
        return actor.rollDeathSave(config, dialog, message);
      }
    }
  })();
  const [rolled] = rolls ?? [];
  if (!rolled) throw new Rejection('Foundry did not make the roll');
  return { name, roll: rollData(rolled) };
}
