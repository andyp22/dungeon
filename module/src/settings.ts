import { BRIDGE_SETTING, MODULE_ID, QUIET_SECONDS } from '@dungeon/shared';

const UNTICKED = 'untickedCompendiums';
const QUIET = 'quietSeconds';
/** `CONST.DOCUMENT_OWNERSHIP_LEVELS` */
const NONE = 0;
const OBSERVER = 2;

/** How long the DM waits for a player who acts in Foundry. Whatever is not a valid time counts as the default. */
export function readQuietSeconds(): number {
  const value = game.settings.get(MODULE_ID, QUIET);
  return typeof value === 'number' && value >= QUIET_SECONDS.min && value <= QUIET_SECONDS.max ? value : QUIET_SECONDS.default;
}

/** The compendiums the DM may not use. What is not in the list is allowed, so a new one is too. */
export function readUnticked(): string[] {
  const value = game.settings.get(MODULE_ID, UNTICKED);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

function element<Tag extends keyof HTMLElementTagNameMap>(page: Document, tag: Tag, text = '', attributes: Record<string, string> = {}) {
  const made = page.createElement(tag);
  made.textContent = text;
  for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, value);
  return made;
}

/** A checkbox for each compendium, grouped by the package it comes from. */
export function compendiumForm(page: Document, packs: Iterable<FoundryPack>, unticked: string[]): HTMLElement {
  const form = element(page, 'div', '', { class: 'standard-form scrollable', style: 'max-height: 70vh; overflow-y: auto' });
  form.append(
    element(page, 'p', 'The Dungeon Master can search and read the ticked compendiums, and bring items, monsters, companions and scenes from them into the game. Players see none of this.', { class: 'hint' }),
  );
  const groups = Map.groupBy([...packs], ({ metadata }) => metadata.packageName);
  for (const [name, group] of [...groups].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    const set = element(page, 'fieldset');
    set.append(element(page, 'legend', name));
    for (const { collection, title, documentName } of group.sort((a, b) => a.title.localeCompare(b.title, 'en'))) {
      const label = element(page, 'label', '', { style: 'display: flex; gap: 0.5em; align-items: center' });
      const box = element(page, 'input', '', { type: 'checkbox', name: collection });
      box.checked = !unticked.includes(collection);
      label.append(box, element(page, 'span', title), element(page, 'small', `${collection} (${documentName})`));
      set.append(label);
    }
    form.append(set);
  }
  const footer = element(page, 'footer', '', { class: 'form-footer' });
  for (const [tick, text] of [['all', 'Select all'], ['none', 'Select none']] as const) {
    const button = element(page, 'button', text, { type: 'button', 'data-tick': tick });
    button.addEventListener('click', () => {
      for (const box of form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) box.checked = tick === 'all';
    });
    footer.append(button);
  }
  footer.append(element(page, 'button', 'Save', { type: 'submit' }));
  form.append(footer);
  return form;
}

/** What to store after the form was changed. Compendiums that are not here now keep their place. */
export function untickedAfter(form: HTMLElement, before: string[]): string[] {
  const boxes = [...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  const here = new Set(boxes.map(({ name }) => name));
  return [...boxes.filter(({ checked }) => !checked).map(({ name }) => name), ...before.filter((id) => !here.has(id))];
}

/** The window behind the button in the settings. Made late, as Foundry's class must exist. Checked against 13.351. */
export function compendiumMenu() {
  return class CompendiumMenu extends foundry.applications.api.ApplicationV2 {
    static override DEFAULT_OPTIONS = {
      id: `${MODULE_ID}-compendiums`,
      tag: 'form',
      window: { title: "The Dungeon Master's compendiums" },
      position: { width: 560 },
      form: {
        closeOnSubmit: true,
        handler: async (_event: Event, form: HTMLElement) => {
          await game.settings.set(MODULE_ID, UNTICKED, untickedAfter(form, readUnticked()));
        },
      },
    };
    override _canRender() {
      return game.user.isGM;
    }
    override _renderHTML() {
      return Promise.resolve(compendiumForm(document, game.packs, readUnticked()));
    }
    override _replaceHTML(result: HTMLElement, content: HTMLElement) {
      content.replaceChildren(result);
    }
  };
}

/** A checkbox for each actor that could join the party. Those the DM made as monsters are left out, and one it made as a companion stays when it is let go. */
export function companionForm(page: Document, actors: Iterable<FoundryActor>): HTMLElement {
  const form = element(page, 'div', '', { class: 'standard-form scrollable', style: 'max-height: 70vh; overflow-y: auto' });
  form.append(element(
    page, 'p',
    'The Dungeon Master plays the ticked actors as members of the party: they act, talk and fight on their own. Every player can then read their sheets. Leave your own character unticked.', { class: 'hint' },
  ));
  const own = [...actors].filter((actor) => {
    const { kindOf, spawn, companion } = actor.flags?.[MODULE_ID] ?? {};
    return (actor.type === 'character' || actor.type === 'npc') && (companion !== undefined || (kindOf === undefined && spawn === undefined));
  });
  for (const actor of own.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const label = element(page, 'label', '', { style: 'display: flex; gap: 0.5em; align-items: center' });
    const box = element(page, 'input', '', { type: 'checkbox', name: actor.id });
    box.checked = actor.flags?.[MODULE_ID]?.companion === true;
    label.append(box, element(page, 'span', actor.name), element(page, 'small', `(${actor.type})`));
    form.append(label);
  }
  if (!own.length) form.append(element(page, 'p', 'There are no actors in this world yet.'));
  const footer = element(page, 'footer', '', { class: 'form-footer' });
  footer.append(element(page, 'button', 'Save', { type: 'submit' }));
  form.append(footer);
  return form;
}

/** Marks and unmarks the actors as the form has them. A companion has one sheet, so its tokens must not have copies of it. */
export async function companionsAfter(form: HTMLElement): Promise<void> {
  const boxes = new Map([...form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map(({ name, checked }) => [name, checked]));
  for (const actor of game.actors) {
    const companion = boxes.get(actor.id);
    if (companion === undefined || companion === (actor.flags?.[MODULE_ID]?.companion === true)) continue;
    // Everyone may read the sheet of who travels with them, as with a companion that the DM made.
    const hidden = companion && (actor.ownership?.default ?? NONE) < OBSERVER;
    await actor.update({ [`flags.${MODULE_ID}.companion`]: companion, ...(companion && { 'prototypeToken.actorLink': true }), ...(hidden && { 'ownership.default': OBSERVER }) });
    if (!companion) continue;
    for (const scene of game.scenes) {
      for (const token of scene.tokens) if (token.actorId === actor.id && !token.actorLink) await token.update({ actorLink: true });
    }
  }
}

/** The window behind the other button. Made late, as `compendiumMenu` is. */
export function companionMenu() {
  return class CompanionMenu extends foundry.applications.api.ApplicationV2 {
    static override DEFAULT_OPTIONS = {
      id: `${MODULE_ID}-companions`,
      tag: 'form',
      window: { title: 'Companions' },
      position: { width: 420 },
      form: { closeOnSubmit: true, handler: (_event: Event, form: HTMLElement) => companionsAfter(form) },
    };
    override _canRender() {
      return game.user.isGM;
    }
    override _renderHTML() {
      return Promise.resolve(companionForm(document, game.actors));
    }
    override _replaceHTML(result: HTMLElement, content: HTMLElement) {
      content.replaceChildren(result);
    }
  };
}

/** Call it at `init`. */
export function registerSettings() {
  // Client scope stays in this browser. A world setting would be sent to every player.
  game.settings.register(MODULE_ID, BRIDGE_SETTING, { scope: 'client', config: false, type: Object, default: {} });
  // Players can read this one. It may hold the ids of compendiums and nothing else.
  game.settings.register(MODULE_ID, UNTICKED, { scope: 'world', config: false, type: Array, default: [] });
  const { min, max, default: usual } = QUIET_SECONDS;
  // Of the world, so that the DM's client has it when another Game Master saves it. Players can read it too.
  game.settings.register(MODULE_ID, QUIET, {
    name: 'Seconds to wait for a player',
    hint: `In a fight, how many seconds you must have done nothing in Foundry before the Dungeon Master takes up what you did. From ${min} to ${max}; ${usual} if it is empty.`,
    scope: 'world',
    config: true,
    // Without a step it is a box to type in and not a slider.
    type: new foundry.data.fields.NumberField({ required: true, nullable: true, min, max }),
    default: usual,
  });
  game.settings.registerMenu(MODULE_ID, 'compendiums', {
    name: "The Dungeon Master's compendiums",
    label: 'Choose compendiums',
    hint: 'Which compendiums the Dungeon Master may search, read and take things from.',
    icon: 'fa-solid fa-book-atlas',
    type: compendiumMenu(),
    restricted: true,
  });
  game.settings.registerMenu(MODULE_ID, 'companions', {
    name: 'Companions',
    label: 'Choose companions',
    hint: 'Which actors the Dungeon Master plays as members of the party.',
    icon: 'fa-solid fa-people-group',
    type: companionMenu(),
    restricted: true,
  });
}
