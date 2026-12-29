import { ABILITIES, LIMITS, clip, htmlToText } from '@dungeon/shared';

/** A part of an entry's text, with a heading if it is one of several. */
export interface Section {
  name: string | null;
  text: string;
}

/** The documents inside another, by type: the pages of a journal and what an adventure holds. */
export function children(document: FoundryDocument, kind: string): { kind: string; document: FoundryDocument }[] {
  const fields: Record<string, string> =
    kind === 'JournalEntry'
      ? { pages: 'JournalEntryPage' }
      : kind === 'Adventure'
        ? { journal: 'JournalEntry', scenes: 'Scene', actors: 'Actor', items: 'Item', tables: 'RollTable', macros: 'Macro', cards: 'Cards', playlists: 'Playlist' }
        : {};
  const held = document as unknown as Record<string, Iterable<FoundryDocument> | undefined>;
  return Object.entries(fields).flatMap(([field, type]) => [...(held[field] ?? [])].map((child) => ({ kind: type, document: child })));
}

type Data = Record<string, unknown>;
const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const inside = (value: unknown, ...path: string[]): unknown => path.reduce<unknown>((at, key) => (isData(at) ? at[key] : undefined), value);
const list = (value: unknown): unknown[] => (value && typeof value === 'object' && Symbol.iterator in value ? [...(value as Iterable<unknown>)] : []);
const shown = (value: unknown): string => (typeof value === 'string' ? htmlToText(value) : typeof value === 'number' ? String(value) : '');
const lines = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join('\n');
const titled = (title: string, text: string) => (text ? `${title}: ${text}` : '');
const signed = (value: unknown) => (typeof value === 'number' ? `${value < 0 ? '' : '+'}${value}` : '');

/** Of no use to a DM, or shown elsewhere. */
const SKIPPED = new Set(['description', 'activities', 'source', 'identifier', 'biography', 'unidentified', 'flags', 'img', '_stats', '_id', 'ownership', 'sort', 'folder']);

/** Everything in some data that says something, as `path: value`. The data must be a document's source, which has no loops. */
function facts(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) {
    const plain = value.filter((item) => typeof item !== 'object').map(shown).filter(Boolean);
    return [...(plain.length ? [`${path}: ${plain.join(', ')}`] : []), ...value.filter(isData).flatMap((item) => facts(item, path))];
  }
  if (isData(value)) {
    return Object.entries(value).flatMap(([key, inner]) => (SKIPPED.has(key) ? [] : facts(inner, path ? `${path}.${key}` : key)));
  }
  if (value === true) return [`${path}: yes`];
  const text = value === 0 ? '' : shown(value);
  return text ? [`${path}: ${text}`] : [];
}

/** What `dnd5e` 5.2.5 has worked out for an item's activities: to hit, damage and difficulty. */
const activities = (item: FoundryDocument) =>
  list(inside(item, 'system', 'activities')).flatMap((activity) => {
    const label = (key: string) => shown(inside(activity, 'labels', key));
    const toHit = label('toHit');
    const damage = list(inside(activity, 'labels', 'damage')).map((part) => shown(inside(part, 'label'))).filter(Boolean).join(' and ');
    const numbers = [toHit && `${toHit} to hit`, damage && `damage ${damage}`, label('save')].filter(Boolean).join('; ');
    return numbers ? [`${shown(inside(activity, 'name')) || shown(inside(activity, 'type'))}: ${numbers}`] : [];
  });

const describeItem = (item: FoundryDocument, source: Data) =>
  lines(...facts(source.system), ...activities(item), shown(inside(source, 'system', 'description', 'value')));

function describeActor(actor: FoundryDocument, source: Data): string {
  const worked = (...path: string[]) => inside(actor, 'system', ...path);
  const system = isData(source.system) ? source.system : {};
  const formula = shown(worked('attributes', 'hp', 'formula'));
  const items = list((actor as unknown as { items?: unknown }).items) as FoundryDocument[];
  /** What a class item says of its level. Characters have no rating, so their levels are what they are judged by. */
  const levelOf = (item: FoundryDocument) => (item.toObject() as { type?: string; system?: { levels?: number } });
  const levels = items.reduce((sum, item) => sum + (levelOf(item).type === 'class' ? (levelOf(item).system?.levels ?? 0) : 0), 0);
  const character = source.type === 'character';
  return lines(
    shown(source.type),
    titled('Level', character ? shown(worked('details', 'level') || levels || undefined) : ''),
    titled('CR', shown(worked('details', 'cr') ?? inside(system, 'details', 'cr'))),
    `AC ${shown(worked('attributes', 'ac', 'value')) || 'unknown'}`,
    `HP ${shown(worked('attributes', 'hp', 'max')) || 'unknown'}${formula && ` (${formula})`}`,
    ABILITIES.map((key) => [key, worked('abilities', key)] as const)
      .filter(([, ability]) => ability)
      .map(([key, ability]) => `${key} ${shown(inside(ability, 'value'))} (${signed(inside(ability, 'mod'))}), save ${signed(inside(ability, 'save', 'value'))}`)
      .join('; '),
    ...facts({ movement: inside(system, 'attributes', 'movement'), senses: inside(system, 'attributes', 'senses') }),
    ...facts({ skills: inside(system, 'skills'), traits: system.traits, details: system.details, resources: system.resources, spells: system.spells })
      // A character's experience is what it has earned, and is not to be given out again.
      .filter((fact) => !/^(details\.cr|skills\.\w+\.ability):/.test(fact) && !(character && /^details\.(xp|level)\b/.test(fact))),
    shown(inside(system, 'details', 'biography', 'value')),
    ...items.map((item) => {
      const data = item.toObject();
      const { type, system: own } = levelOf(item);
      return `\n- ${shown(item.name)}${type === 'class' && own?.levels ? ` (level ${own.levels})` : ''}\n${lines(...activities(item), shown(inside(data, 'system', 'description', 'value')))}`;
    }),
  );
}

const describePage = (source: Data) =>
  lines(
    shown(inside(source, 'text', 'content')) || clip(shown(inside(source, 'text', 'markdown')), LIMITS.content),
    shown(inside(source, 'image', 'caption')),
    // The pages of dnd5e, such as rules and classes, keep their text in the system's data.
    shown(inside(source, 'system', 'description', 'value')),
    ...facts(source.system),
  );

function describeTable(source: Data): string {
  const rows = list(source.results).map((result) => {
    const [from, to] = list(inside(result, 'range')) as number[];
    const link = shown(inside(result, 'documentUuid'));
    const text = [shown(inside(result, 'name')), shown(inside(result, 'description')) || shown(inside(result, 'text')), link && `[${link}]`];
    return { from: from ?? 0, line: `${from === to ? from : `${from}-${to}`}: ${text.filter(Boolean).join(' ')}` };
  });
  return lines(shown(source.description), titled('Roll', shown(source.formula)), ...rows.sort((a, b) => a.from - b.from).map(({ line }) => line));
}

const namesOf = (title: string, value: unknown, ...keys: string[]) =>
  titled(title, list(value).map((item) => keys.map((key) => shown(inside(item, key))).find(Boolean)).filter(Boolean).join(', '));

/**
 * The text of a document from a compendium, without markup. Links such as `@UUID[...]{name}` and
 * dnd5e's `[[/attack]]` stay as they are written: having Foundry work them out would fetch from
 * other compendiums, which the user may have closed.
 */
export function describe(document: FoundryDocument, kind: string, entry: string): Section[] {
  const source = document.toObject();
  const only = (text: string): Section[] => [{ name: null, text }];
  switch (kind) {
    case 'Actor':
      return only(describeActor(document, source));
    case 'Item':
      return only(describeItem(document, source));
    case 'JournalEntryPage':
      return only(describePage(source));
    case 'JournalEntry':
      return children(document, kind).map(({ document: page }) => ({ name: shown(page.name), text: describePage(page.toObject()) }));
    case 'RollTable':
      return only(describeTable(source));
    case 'Scene':
      return only(lines(
        titled('Shown as', shown(source.navName)),
        namesOf('Tokens', source.tokens, 'name'),
        namesOf('Notes on the map', source.notes, 'text'),
        namesOf('Texts on the map', source.drawings, 'text'),
        namesOf('Regions', source.regions, 'name'),
      ));
    case 'Playlist':
      return only(lines(shown(source.description), namesOf('Sounds', source.sounds, 'name')));
    case 'Cards':
      return only(lines(shown(source.description), ...list(source.cards).map((card) => lines(shown(inside(card, 'name')), shown(inside(card, 'description')), ...facts(inside(card, 'faces')))) ));
    case 'Macro':
      return only(shown(source.command));
    case 'Adventure':
      return only(lines(
        shown(source.caption),
        shown(source.description),
        ...children(document, kind).map(({ kind: type, document: child }) => `${type}: ${shown(child.name)} [${entry}.${type}.${child._id}]`),
      ));
    default:
      return only(lines(...facts(source)));
  }
}

/** Cuts text into pages at the ends of lines, or of words where a line is too long. */
export function paginate(sections: Section[], size: number): { pages: string[]; contents: { name: string; page: number }[] } {
  let text = '';
  const starts: { name: string; at: number }[] = [];
  for (const section of sections) {
    if (text) text += '\n\n';
    if (section.name !== null) {
      starts.push({ name: section.name, at: text.length });
      text += `## ${section.name}\n`;
    }
    text += section.text;
  }
  const pages: string[] = [];
  const ends: number[] = [];
  for (let start = 0; start < text.length || !pages.length; ) {
    let end = start + size;
    if (end < text.length) {
      const window = text.slice(start, end);
      const cut = [window.lastIndexOf('\n'), window.lastIndexOf(' ')].find((at) => at > size / 2);
      if (cut !== undefined) end = start + cut + 1;
      // Not through the middle of a character.
      else if (/[\ud800-\udbff]$/.test(window)) end -= 1;
    }
    pages.push(text.slice(start, end));
    ends.push(end);
    start = end;
  }
  return { pages, contents: starts.map(({ name, at }) => ({ name, page: ends.findIndex((end) => at < end) + 1 })) };
}
