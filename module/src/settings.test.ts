// @vitest-environment happy-dom
import { MODULE_ID } from '@dungeon/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compendiumForm, compendiumMenu, readUnticked, registerSettings, untickedAfter } from './settings';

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
  vi.stubGlobal('foundry', { applications: { api: { ApplicationV2 } } });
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
