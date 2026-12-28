// @vitest-environment happy-dom
import { MODULE_ID } from '@dungeon/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { companionForm, companionMenu, companionsAfter, compendiumForm, compendiumMenu, readQuietSeconds, readUnticked, registerSettings, untickedAfter } from './settings';

const pack = (collection: string, title: string, documentName = 'Item', packageType = 'module') => ({
  collection, title, documentName, metadata: { packageName: collection.split('.')[0] ?? '', packageType },
});
const packs = [pack('dnd5e.monsters', 'Monsters', 'Actor', 'system'), pack('book.b', 'B <i>'), pack('dnd5e.items', 'Items', 'Item', 'system'), pack('book.a', 'A', 'JournalEntry')] as unknown as FoundryPack[];
const boxes = (form: HTMLElement) => [...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const state = (form: HTMLElement) => Object.fromEntries(boxes(form).map(({ name, checked }) => [name, checked]));

const settings = { register: vi.fn(), registerMenu: vi.fn(), get: vi.fn<() => unknown>(() => ['book.a', 'gone.pack']), set: vi.fn(() => Promise.resolve()) };
beforeEach(() => {
  vi.clearAllMocks();
  class ApplicationV2 {}
  class NumberField {
    constructor(public options: object) {}
  }
  vi.stubGlobal('foundry', { applications: { api: { ApplicationV2 } }, data: { fields: { NumberField } } });
  vi.stubGlobal('game', { settings, packs, user: { isGM: true } });
});

describe('the form', () => {
  it('lists every compendium by package, ticked unless it was unticked', () => {
    const form = compendiumForm(document, packs, ['book.a']);
    expect(state(form)).toEqual({ 'book.a': false, 'book.b': true, 'dnd5e.items': true, 'dnd5e.monsters': true });
    expect([...form.querySelectorAll('legend')].map(({ textContent }) => textContent)).toEqual(['book', 'dnd5e']);
    const text = form.textContent;
    for (const part of ['Monsters', 'dnd5e.monsters', 'Actor', 'B <i>', 'JournalEntry']) expect(text).toContain(part);
    expect(form.querySelector('i')).toBeNull();
  });

  it('ticks all or none', () => {
    const form = compendiumForm(document, packs, []);
    form.querySelector<HTMLButtonElement>('[data-tick="none"]')?.click();
    expect(boxes(form).some(({ checked }) => checked)).toBe(false);
    form.querySelector<HTMLButtonElement>('[data-tick="all"]')?.click();
    expect(boxes(form).every(({ checked }) => checked)).toBe(true);
  });
});

it('keeps what was unticked and is not installed now', () => {
  const form = compendiumForm(document, packs, ['book.a', 'gone.pack']);
  const [first, second] = boxes(form);
  if (first) first.checked = true;
  if (second) second.checked = false;
  expect(untickedAfter(form, ['book.a', 'gone.pack'])).toEqual(['book.b', 'gone.pack']);
});

it.each([[undefined], [null], [{}], ['x'], [[1, 'a.b']]])('reads a setting that holds %j', (value) => {
  settings.get.mockReturnValueOnce(value);
  expect(readUnticked()).toEqual(Array.isArray(value) ? ['a.b'] : []);
});

describe('the quiet time', () => {
  it('is a setting of the world that a Game Master types in, with no reload', () => {
    registerSettings();
    const [, , setting] = settings.register.mock.calls.find(([, key]) => key === 'quietSeconds') as [string, string, { type: { options: object } }];
    expect(setting).toMatchObject({ scope: 'world', config: true, default: 8, name: expect.any(String), hint: expect.stringMatching(/seconds/) });
    expect(setting).not.toHaveProperty('requiresReload');
    // With a step it would be a slider.
    expect(setting.type.options).toEqual({ required: true, nullable: true, min: 1, max: 300 });
  });

  it.each([[8, 8], [1, 1], [300, 300], [2.5, 2.5], [0, 8], [301, 8], [null, 8], ['20', 8], [Number.NaN, 8], [undefined, 8], [{}, 8]])('that holds %j counts as %d s', (value, seconds) => {
    settings.get.mockReturnValueOnce(value);
    expect(readQuietSeconds()).toBe(seconds);
    expect(settings.get).toHaveBeenCalledWith(MODULE_ID, 'quietSeconds');
  });
});

describe('the menu', () => {
  it('is registered for those who may change settings, with a world setting that holds only what is unticked', () => {
    registerSettings();
    expect(settings.register).toHaveBeenCalledWith(MODULE_ID, 'untickedCompendiums', { scope: 'world', config: false, type: Array, default: [] });
    expect(settings.registerMenu).toHaveBeenCalledWith(MODULE_ID, 'compendiums', expect.objectContaining({ restricted: true, type: expect.any(Function) }));
  });

  type Menu = { _canRender: () => unknown; _renderHTML: () => Promise<HTMLElement>; _replaceHTML: (result: HTMLElement, content: HTMLElement) => void };
  type Options = { tag: string; form: { closeOnSubmit: boolean; handler: (event: Event, form: HTMLElement) => Promise<void> } };

  it('shows the form and saves it', async () => {
    const Menu = compendiumMenu();
    const menu = new Menu() as unknown as Menu;
    const content = document.createElement('form');
    menu._replaceHTML(await menu._renderHTML(), content);
    expect(state(content)).toMatchObject({ 'book.a': false, 'book.b': true });
    const { tag, form } = Menu.DEFAULT_OPTIONS as Options;
    expect(tag).toBe('form');
    expect(form.closeOnSubmit).toBe(true);
    for (const box of boxes(content)) box.checked = box.name !== 'book.b';
    await form.handler(new Event('submit'), content);
    expect(settings.set).toHaveBeenCalledExactlyOnceWith(MODULE_ID, 'untickedCompendiums', ['book.b', 'gone.pack']);
  });

  it('is closed to a player who may change settings', () => {
    vi.stubGlobal('game', { settings, packs, user: { isGM: false } });
    const menu = new (compendiumMenu())() as unknown as Menu;
    expect(menu._canRender()).toBe(false);
  });
});

describe('the companions', () => {
  const flag = { [MODULE_ID]: { companion: true } };
  const actor = (id: string, name: string, flags: object = {}) => ({ id, name, type: 'character', flags, update: vi.fn(() => Promise.resolve()) });
  const token = (actorId: string, actorLink = false) => ({ actorId, actorLink, update: vi.fn(() => Promise.resolve()) });
  const table = () => {
    const [tordek, mira, goblin] = [actor('a1', 'Tordek'), actor('a2', 'Mira', flag), actor('a3', 'Goblin', { [MODULE_ID]: { kindOf: 'x' } })];
    const tokens = [token('a1'), token('a1', true), token('a2')];
    const actors = [tordek, mira, goblin, { ...actor('a4', 'A cart'), type: 'vehicle' }];
    vi.stubGlobal('game', { settings, actors, scenes: [{ tokens }], user: { isGM: true } });
    return { tordek, mira, tokens, actors: actors as unknown as FoundryActor[] };
  };

  it('are chosen among the actors the user made', () => {
    const { actors } = table();
    expect(state(companionForm(document, actors))).toEqual({ a1: false, a2: true });
  });

  it('are marked, with tokens that share the sheet, and only where something changed', async () => {
    const { actors, tordek, mira, tokens } = table();
    const form = companionForm(document, actors);
    for (const box of boxes(form)) box.checked = true;
    await companionsAfter(form);
    // Everyone at the table can open the sheet of who travels with them.
    expect(tordek.update).toHaveBeenCalledExactlyOnceWith({ [`flags.${MODULE_ID}.companion`]: true, 'prototypeToken.actorLink': true, 'ownership.default': 2 });
    expect(tokens.map(({ update }) => update.mock.calls.length)).toEqual([1, 0, 0]);
    expect(mira.update).not.toHaveBeenCalled();
  });

  it('keep a sheet that everyone may do more with already', async () => {
    const owned = { ...actor('a6', 'Pip'), ownership: { default: 3 } };
    vi.stubGlobal('game', { settings, actors: [owned], scenes: [], user: { isGM: true } });
    const form = companionForm(document, [owned] as unknown as FoundryActor[]);
    for (const box of boxes(form)) box.checked = true;
    await companionsAfter(form);
    expect(owned.update).toHaveBeenCalledExactlyOnceWith({ [`flags.${MODULE_ID}.companion`]: true, 'prototypeToken.actorLink': true });
  });

  it('that the DM made can be let go and chosen again', () => {
    const made = (companion: boolean) => [{ ...actor('a5', 'Priest', { [MODULE_ID]: { companion, spawn: 'turn-1' } }) }] as unknown as FoundryActor[];
    expect(state(companionForm(document, made(true)))).toEqual({ a5: true });
    expect(state(companionForm(document, made(false)))).toEqual({ a5: false });
  });

  it('are let go again', async () => {
    const { actors, mira } = table();
    const form = companionForm(document, actors);
    for (const box of boxes(form)) box.checked = false;
    await companionsAfter(form);
    expect(mira.update).toHaveBeenCalledExactlyOnceWith({ [`flags.${MODULE_ID}.companion`]: false });
  });

  it('are the business of a Game Master', () => {
    const { actors } = table();
    vi.stubGlobal('game', { settings, actors, user: { isGM: false } });
    expect((new (companionMenu())() as unknown as { _canRender: () => boolean })._canRender()).toBe(false);
  });
});
