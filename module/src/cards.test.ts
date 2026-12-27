// @vitest-environment happy-dom
import { MODULE_ID } from '@dungeon/shared';
import { beforeEach, expect, it, vi } from 'vitest';
import { type RollRequest, cardContent, renderRollCard, rollFor } from './cards';

const ANN = 'player0000000001';
const BOB = 'player0000000002';
const DM = 'dmUser0000000001';
const request: RollRequest = {
  id: 'turn-1-2', actorId: 'actor00000000001', roll: { kind: 'skill', skill: 'prc' }, advantage: 'advantage', bonus: '1d4', asked: [ANN], private: false,
};
const actor = () => ({
  name: 'Tordek',
  rollSkill: vi.fn<(...args: unknown[]) => Promise<object[] | null>>(() => Promise.resolve([{}])),
  rollAbilityCheck: vi.fn<(...args: unknown[]) => Promise<object[] | null>>(() => Promise.resolve([{}])),
  rollSavingThrow: vi.fn<(...args: unknown[]) => Promise<object[] | null>>(() => Promise.resolve([{}])),
  rollToolCheck: vi.fn<(...args: unknown[]) => Promise<object[] | null>>(() => Promise.resolve([{}])),
  rollDeathSave: vi.fn<(...args: unknown[]) => Promise<object[] | null>>(() => Promise.resolve([{}])),
});
const card = (changes: Partial<RollRequest> = {}, author = { id: DM, isGM: true }) => ({
  id: 'card', author, flags: { [MODULE_ID]: { rollRequest: { ...request, ...changes } } },
});

const roll = vi.fn(() => Promise.resolve(true));
const render = (message: object, { userId = ANN, answered = false } = {}) => {
  const html = document.createElement('li');
  html.innerHTML = '<div class="message-content">Perception</div>';
  renderRollCard(message as never, html, { userId, answered: () => answered, roll });
  return html;
};
beforeEach(() => void roll.mockReset().mockResolvedValue(true));

it('says what to roll, as text only', () => {
  const html = cardContent({ name: '<b>Tordek</b>', what: 'Perception', advantage: 'advantage', bonus: '1d4', reason: 'Listen [[1d20]] <img>' });
  expect(html).toContain('&lt;b&gt;Tordek');
  expect(html).toContain('advantage');
  expect(html).toContain('1d4');
  expect(html).not.toMatch(/<img|<b>|\[\[/);
});

it('gives the player who is asked a button, which rolls once', async () => {
  const button = render(card()).querySelector('button');
  button?.click();
  button?.click();
  await vi.waitFor(() => expect(roll).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'turn-1-2' }), DM));
  expect(button?.disabled).toBe(true);
});

it('lets the player try again when nothing was rolled', async () => {
  roll.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('no'));
  const button = render(card({ id: 'again' })).querySelector('button');
  for (const calls of [1, 2, 3]) {
    button?.click();
    await vi.waitFor(() => expect(roll).toHaveBeenCalledTimes(calls));
    await Promise.resolve();
    await Promise.resolve();
  }
});

it.each([
  ['another player', card(), { userId: BOB }],
  ['the DM', card(), { userId: DM }],
  ['a card that no Game Master made', card({}, { id: BOB, isGM: false }), {}],
  ['a card that was answered', card(), { answered: true }],
  ['a card that was withdrawn', card({ closed: 'withdrawn' }), {}],
  ['any other message', { id: 'x', author: { id: DM, isGM: true }, flags: {} }, {}],
])('gives no button to %s', (_case, message, options) => {
  expect(render(message, options).querySelector('button')).toBeNull();
});

it('says that a withdrawn card is no longer needed', () => {
  expect(render(card({ closed: 'withdrawn' })).textContent).toMatch(/no longer/);
});

it.each([
  [{ kind: 'skill', skill: 'prc' }, 'rollSkill', { skill: 'prc' }],
  [{ kind: 'skill', skill: 'ath', ability: 'con' }, 'rollSkill', { skill: 'ath', ability: 'con' }],
  [{ kind: 'check', ability: 'str' }, 'rollAbilityCheck', { ability: 'str' }],
  [{ kind: 'save', ability: 'dex' }, 'rollSavingThrow', { ability: 'dex' }],
  [{ kind: 'tool', tool: 'thief', ability: 'dex' }, 'rollToolCheck', { tool: 'thief', ability: 'dex' }],
  [{ kind: 'death' }, 'rollDeathSave', {}],
] as const)('rolls %o through dnd5e, without a dialog', async (what, method, config) => {
  const hero = actor();
  const plain = { ...request, roll: what, advantage: 'normal' as const, bonus: undefined };
  expect(await rollFor(hero as never, plain, DM, vi.fn())).toBe(true);
  expect(hero[method]).toHaveBeenCalledExactlyOnceWith(
    config, { configure: false }, { rollMode: 'publicroll', data: { flags: { [MODULE_ID]: { rollResult: 'turn-1-2' } } } },
  );
});

it('passes on advantage and a bonus, and hides a private roll from the others', async () => {
  const hero = actor();
  await rollFor(hero as never, { ...request, private: true }, DM, vi.fn());
  expect(hero.rollSkill).toHaveBeenCalledWith(
    { skill: 'prc', advantage: true, rolls: [{ parts: ['1d4'] }] },
    { configure: false },
    { rollMode: 'gmroll', data: { whisper: [DM], flags: { [MODULE_ID]: { rollResult: 'turn-1-2' } } } },
  );
});

it('rolls plain dice with the bonus, and says when dnd5e rolled nothing', async () => {
  const dice = vi.fn(() => Promise.resolve());
  const hero = actor();
  expect(await rollFor(hero as never, { ...request, roll: { kind: 'dice', formula: '2d6' } }, DM, dice)).toBe(true);
  expect(dice).toHaveBeenCalledWith('2d6 + 1d4', expect.objectContaining({ rollMode: 'publicroll' }));
  hero.rollSkill.mockResolvedValueOnce(null);
  expect(await rollFor(hero as never, request, DM, dice)).toBe(false);
});
