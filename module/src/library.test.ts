import { LIMITS } from '@dungeon/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Library, createLibrary } from './library';
import { Rejection } from './rejection';

// Everything in here is made up for the tests. No text from a book may stand in this file.

let ids = 0;
const nextId = () => `id${String(++ids).padStart(14, '0')}`;
interface Doc { _id: string; name: string; type?: string; toObject: () => Record<string, unknown>; [key: string]: unknown }
const doc = (name: string, source: Record<string, unknown> = {}, live: Record<string, unknown> = {}): Doc => {
  const _id = nextId();
  return { _id, name, ...(typeof source.type === 'string' && { type: source.type }), ...live, toObject: () => ({ _id, name, ...source }) };
};
const page = (name: string, content: string, more: object = {}) => doc(name, { type: 'text', text: { content }, ...more });
const journal = (name: string, ...pages: Doc[]) => doc(name, {}, { pages });

function pack(collection: string, documentName: string, docs: Doc[], { title = collection, sourceBook }: { title?: string; sourceBook?: string } = {}) {
  const index = docs.map(({ _id, name, type }) => ({ _id, name, ...(type && { type }) }));
  return {
    collection, title, documentName,
    metadata: { packageName: collection.split('.')[0] ?? '', packageType: 'module', flags: { dnd5e: { sourceBook } } },
    index: Object.assign(index, { size: index.length }),
    getIndex: vi.fn(() => Promise.resolve()),
    getDocument: vi.fn((id: string) => Promise.resolve(docs.find(({ _id }) => _id === id))),
    getDocuments: vi.fn(() => Promise.resolve(docs)),
  };
}

const goblin = doc('Gobbo', { type: 'npc', system: { attributes: { movement: { walk: 30, units: 'ft' } }, details: { biography: { value: '<p>Likes <b>cheese</b></p>' }, cr: 0.5 }, traits: { languages: { value: ['common'] } } } }, {
  system: {
    abilities: { str: { value: 8, mod: -1, save: { value: -1 } } },
    attributes: { ac: { value: 15 }, hp: { max: 7, formula: '2d6' } },
    details: { cr: 0.5 },
  },
  items: [doc('Poke', { type: 'weapon', system: { description: { value: '<p>It pokes.</p>' } } }, {
    system: { activities: [{ name: '', type: 'attack', labels: { toHit: '+4', damage: [{ label: '1d6 + 2 Piercing' }] } }, { name: 'Trip', type: 'save', labels: { save: 'DC 11 Strength' } }] },
  })],
});
const crypt = page('The Crypt', `<h2>Entrance</h2><p>Dark. @UUID[Compendium.adv.book.JournalEntry.x]{See}</p>${'<p>Deep and dusty hall.</p>'.repeat(1_000)}`);
const tower = page('The Tower', '<section class="secret">The mage is a cat.</section>');
const book = journal('Chapter One', crypt, tower);
const table = doc('Weather', { formula: '1d4', results: [{ range: [3, 4], description: 'Rain', name: '' }, { range: [1, 2], description: '<p>Sun</p>', name: '' }] });
const nestedJournal = journal('Part Two', page('The Well', 'Wet.'));
const adventure = doc('The Lost Sock', { description: '<p>Find it.</p>' }, { journal: new Set([nestedJournal]), actors: new Set([doc('Sock Thief', { type: 'npc', system: {} })]) });
const thing = doc('Magic Sock', { type: 'loot', system: { quantity: 1, description: { value: 'Warm.' } } }, { system: { quantity: 1 } });
const zap = doc('Zap', { type: 'spell', system: { level: 1, description: { value: 'Zaps.' } } }, { system: { level: 1 } });

const packs = [
  pack('sys.monsters24', 'Actor', [doc('Gobbo', { type: 'npc' })], { sourceBook: 'SRD 5.2' }),
  pack('sys.monsters', 'Actor', [goblin, doc('Gobbo Chief', { type: 'npc' })], { sourceBook: 'SRD 5.1' }),
  pack('adv.book', 'JournalEntry', [book]),
  pack('adv.tables', 'RollTable', [table]),
  pack('adv.adventure', 'Adventure', [adventure]),
  pack('world.stuff', 'Item', [thing, zap]),
];
let unticked: string[];
let library: Library;
beforeEach(() => {
  unticked = [];
  for (const each of packs) for (const method of [each.getIndex, each.getDocument, each.getDocuments]) method.mockClear();
  library = createLibrary({ packs: () => packs as never, unticked: () => unticked });
});
const search = (query: string, more: object = {}) => library.search({ query, page: 1, ...more });
const names = async (query: string, more: object = {}) => (await search(query, more)).hits.map(({ name, compendium }) => `${compendium}: ${name}`);
const entry = async (query: string) => (await search(query)).hits[0]?.entry ?? '';
const read = async (query: string, at = 1) => library.read({ entry: await entry(query), page: at });

describe('listing', () => {
  it('names every compendium of the world, of every kind', () => {
    const { compendiums, pages } = library.list(1);
    expect(compendiums.map(({ id }) => id).sort()).toEqual(packs.map(({ collection }) => collection).sort());
    expect(compendiums).toContainEqual({ id: 'sys.monsters', title: 'sys.monsters', type: 'Actor', entries: 2, rules: '2014' });
    expect(pages).toBe(1);
  });
});

describe('finding', () => {
  it('puts the best match first, and 2014 before 2024', async () => {
    const { hits, total } = await search('gobbo');
    expect(hits.map(({ name, rules }) => [name, rules])).toEqual([['Gobbo', '2014'], ['Gobbo Chief', '2014'], ['Gobbo', '2024']]);
    expect(total).toBe(3);
  });

  it('never lets 2024 entries push 2014 ones to a later page', async () => {
    const things = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => doc(`${prefix} ${i}`, { type: 'loot' }));
    const newer = pack('sys.new', 'Item', things('Rope', LIMITS.hits + 5), { sourceBook: 'SRD 5.2' });
    const older = pack('sys.old', 'Item', things('Old Rope', 2), { sourceBook: 'SRD 5.1' });
    const unknown = pack('mod.any', 'Item', things('Odd Rope', 2));
    const { hits } = await createLibrary({ packs: () => [newer, older, unknown] as never, unticked: () => [] }).search({ query: 'rope', page: 1 });
    expect(hits.slice(0, 5).map(({ rules }) => rules)).toEqual([null, null, '2014', '2014', '2024']);
  });

  it('looks for journal pages and inside adventures too', async () => {
    expect(await names('crypt')).toEqual(['adv.book: Chapter One > The Crypt']);
    expect(await names('well')).toEqual(['adv.adventure: The Lost Sock > Part Two > The Well']);
    expect(await names('sock thief')).toEqual(['adv.adventure: The Lost Sock > Sock Thief']);
  });

  it('can be narrowed by type and compendium, and lists all without words', async () => {
    expect(await names('', { type: 'spell' })).toEqual(['world.stuff: Zap']);
    expect(await names('', { type: 'item' })).toEqual(['world.stuff: Magic Sock', 'world.stuff: Zap']);
    expect(await names('', { compendium: 'sys.monsters' })).toEqual(['sys.monsters: Gobbo', 'sys.monsters: Gobbo Chief']);
  });

  it('comes in pages', async () => {
    const many = pack('big.pack', 'Item', Array.from({ length: LIMITS.hits + 1 }, (_, i) => doc(`Thing ${String(i).padStart(3, '0')}`, { type: 'loot' })));
    const big = createLibrary({ packs: () => [many] as never, unticked: () => [] });
    expect(await big.search({ query: 'thing', page: 1 })).toMatchObject({ total: LIMITS.hits + 1, pages: 2 });
    expect((await big.search({ query: 'thing', page: 2 })).hits.map(({ name }) => name)).toEqual([`Thing 0${LIMITS.hits}`]);
  });

  it('goes on when one compendium is broken', async () => {
    packs[2]?.getDocuments.mockRejectedValueOnce(new Error('corrupt'));
    expect(await names('sock')).toContain('world.stuff: Magic Sock');
  });

  it('takes the rules from the entry where the compendium does not say', async () => {
    const mixed = pack('mod.items', 'Item', [thing]);
    mixed.getIndex.mockImplementation(() => {
      Object.assign(mixed.index[0] as object, { system: { source: { rules: '2024' } } });
      return Promise.resolve();
    });
    const { hits } = await createLibrary({ packs: () => [mixed] as never, unticked: () => [] }).search({ query: '', page: 1 });
    expect(hits[0]?.rules).toBe('2024');
  });
});

describe('a monster', () => {
  const beast = (cr: number | null, xp: number | null) => doc('Beast', { type: 'npc', system: { details: { cr } } }, { system: { details: { cr, xp: { value: xp } } } });

  it('is found with its challenge rating, which the index has to be asked for', async () => {
    const monsters = pack('mod.beasts', 'Actor', [beast(0.25, 50), doc('Hero', { type: 'character' })]);
    monsters.getIndex.mockImplementation(() => {
      Object.assign(monsters.index[0] as object, { system: { details: { cr: 0.25 } } });
      return Promise.resolve();
    });
    const { hits } = await createLibrary({ packs: () => [monsters] as never, unticked: () => [] }).search({ query: '', page: 1 });
    expect(monsters.getIndex).toHaveBeenCalledWith({ fields: ['system.details.cr', 'system.source.rules'] });
    expect(hits.map(({ name, cr }) => [name, cr])).toEqual([['Beast', 0.25], ['Hero', undefined]]);
  });

  it('is found with it inside an adventure too', async () => {
    const hoard = doc('The Hoard', {}, { actors: new Set([beast(3, 700)]) });
    const adventures = createLibrary({ packs: () => [pack('adv.hoard', 'Adventure', [hoard])] as never, unticked: () => [] });
    expect((await adventures.search({ query: 'beast', page: 1 })).hits[0]?.cr).toBe(3);
  });

  it('is read with its challenge rating and the experience dnd5e gives for it', async () => {
    const readOf = async (one: Doc) => {
      const at = createLibrary({ packs: () => [pack('mod.beasts', 'Actor', [one])] as never, unticked: () => [] });
      return at.read({ entry: `Compendium.mod.beasts.Actor.${one._id}`, page: 1 });
    };
    expect(await readOf(beast(0, 10))).toMatchObject({ cr: 0, xp: 10 });
    const unrated = await readOf(beast(null, null));
    expect(unrated).not.toHaveProperty('cr');
    expect(unrated).not.toHaveProperty('xp');
  });

  it('is read with the numbers dnd5e works out, though an Adventure holds its actors without them', async () => {
    // Foundry 13.351 gives the actors inside an Adventure no class of the system, so nothing is derived.
    const bare = doc('Beast', { type: 'npc', system: { details: { cr: 3 } } }, { system: { details: { cr: 3 } } });
    const built: object[] = [];
    class SystemActor {
      type = 'npc';
      system = { attributes: { ac: { value: 17 } }, details: { cr: 3, xp: { value: 700 } } };
      constructor(private data: object) {
        built.push(data);
      }
      toObject = () => structuredClone(this.data);
    }
    vi.stubGlobal('CONFIG', { Actor: { documentClass: SystemActor } });
    const hoard = pack('adv.hoard', 'Adventure', [doc('The Hoard', {}, { actors: new Set([bare]) })]);
    const at = createLibrary({ packs: () => [hoard] as never, unticked: () => [] });
    const [hit] = (await at.search({ query: 'beast', page: 1 })).hits;
    const read = await at.read({ entry: hit?.entry ?? '', page: 1 });
    expect(read).toMatchObject({ name: 'The Hoard > Beast', cr: 3, xp: 700 });
    expect(read.text).toContain('AC 17');
    expect(built).toEqual([bare.toObject()]);
    vi.unstubAllGlobals();
  });

  it('gives a character its level, and nothing of what it has earned', async () => {
    const fighter = doc('Fighter', { type: 'class', system: { levels: 7 } });
    const hero = doc('Hero', { type: 'character', system: { details: { xp: { value: 23000 } } } }, { items: [fighter], system: { details: { level: 7 } } });
    const at = createLibrary({ packs: () => [pack('mod.cast', 'Actor', [hero])] as never, unticked: () => [] });
    const { text } = await at.read({ entry: `Compendium.mod.cast.Actor.${hero._id}`, page: 1 });
    expect(text).toContain('Level: 7');
    expect(text).toContain('Fighter (level 7)');
    expect(text).not.toMatch(/23000|xp/i);
  });

  it('is told from a character, whose experience is what it has earned', async () => {
    const hero = doc('Hero', { type: 'character' }, { system: { details: { xp: { value: 900 } } } });
    const at = createLibrary({ packs: () => [pack('mod.cast', 'Actor', [hero])] as never, unticked: () => [] });
    expect(await at.read({ entry: `Compendium.mod.cast.Actor.${hero._id}`, page: 1 })).not.toHaveProperty('xp');
  });
});

describe('reading', () => {
  it('gives a stat block with its attacks', async () => {
    const { text, name, rules } = await read('gobbo');
    expect({ name, rules }).toEqual({ name: 'Gobbo', rules: '2014' });
    for (const part of [/AC 15/, /HP 7 \(2d6\)/, /CR: 0\.5/, /str 8 \(-1\)/i, /walk: 30/, /common/, /Poke/, /\+4 to hit/, /1d6 \+ 2 Piercing/, /DC 11/, /It pokes\./, /Likes cheese/]) {
      expect(text).toMatch(part);
    }
    expect(text).not.toMatch(/<\w/);
  });

  it('gives a long journal in pages, and says what is where', async () => {
    const first = await library.read({ entry: await entry('Chapter One'), page: 1 });
    expect(first.pages).toBeGreaterThan(2);
    expect(first.text).toContain('@UUID[Compendium.adv.book.JournalEntry.x]{See}');
    expect(first.contents).toEqual([{ name: 'The Crypt', page: 1 }, { name: 'The Tower', page: first.pages }]);
    let whole = '';
    for (let at = 1; at <= first.pages; at++) {
      const { text, contents } = await library.read({ entry: first.entry, page: at });
      expect(text.length).toBeLessThanOrEqual(LIMITS.pageText);
      if (at > 1) expect(contents).toBeUndefined();
      whole += text;
    }
    expect(whole.match(/Deep and dusty hall\./g)).toHaveLength(1_000);
    expect(whole).toContain('The mage is a cat.');
    await expect(library.read({ entry: first.entry, page: first.pages + 1 })).rejects.toThrow(Rejection);
  });

  it('gives one page of a journal, and what is inside an adventure', async () => {
    expect((await read('tower')).text).toContain('The mage is a cat.');
    expect((await read('well')).text).toContain('Wet.');
    const { text } = await read('lost sock');
    expect(text).toContain('Find it.');
    expect(text).toMatch(/Part Two \[Compendium\.adv\.adventure\.Adventure\.\w+\.JournalEntry\.\w+\]/);
  });

  it('gives the results of a table in order', async () => {
    expect((await read('weather')).text).toMatch(/1d4[^]*1-2: Sun\n3-4: Rain/);
  });

  it('gives an item with its data', async () => {
    const { text } = await read('zap');
    expect(text).toMatch(/level: 1/);
    expect(text).toContain('Zaps.');
  });
});

describe('a compendium that is not ticked', () => {
  const outcome = (work: () => unknown) => Promise.resolve().then(work).then((value) => value, (error: unknown) => error);
  /** What the DM can learn about an entry. */
  const everything = async (at: string, compendium: string) => ({
    list: library.list(1).compendiums.filter(({ id }) => id === compendium),
    search: await search('sock', { compendium }),
    read: await outcome(() => library.read({ entry: at, page: 1 })),
    item: await outcome(() => library.item(at)),
    scene: await outcome(() => library.entry(at, 'Scene')),
  });

  it('is the same as one that does not exist, from the moment it is unticked', async () => {
    const at = await entry('magic sock');
    expect(await library.read({ entry: at, page: 1 })).toMatchObject({ name: 'Magic Sock' });
    unticked = ['world.stuff'];
    const hidden = await everything(at, 'world.stuff');
    expect(hidden).toEqual(await everything(at.replace('world.stuff', 'world.nothing'), 'world.nothing'));
    expect(hidden.read).toBeInstanceOf(Rejection);
    expect(hidden.item).toBeInstanceOf(Rejection);
    expect(await names('magic sock')).toEqual([]);
    unticked = [];
    expect(await names('magic sock')).toHaveLength(1);
  });

  it('is not even opened', async () => {
    unticked = ['adv.book', 'adv.adventure'];
    await search('');
    for (const each of [packs[2], packs[4]]) for (const method of [each?.getDocuments, each?.getIndex, each?.getDocument]) expect(method).not.toHaveBeenCalled();
  });
});

describe('a creature or a scene to bring in', () => {
  it('is taken from an allowed compendium only, and must be what was asked for', async () => {
    const at = await entry('gobbo chief');
    expect((await library.entry(at, 'Actor')).entry).toBe(at);
    await expect(library.entry(at, 'Scene')).rejects.toThrow(/not a scene/);
    await expect(library.entry(await entry('magic sock'), 'Actor')).rejects.toThrow(/not a creature/);
    unticked = ['sys.monsters'];
    await expect(library.entry(at, 'Actor')).rejects.toThrow(Rejection);
  });
});

describe('an item to give away', () => {
  it('can come from any item compendium', async () => {
    expect(await library.item(await entry('magic sock'))).toBe(thing);
  });

  it.each(['zap', 'gobbo', 'crypt'])('cannot be a spell, a monster or a page: %s', async (query) => {
    const at = await entry(query);
    await expect(outcomeOf(library, at)).rejects.toThrow(Rejection);
  });
  const outcomeOf = (from: Library, at: string) => from.item(at);
});

it.each(['', 'x', 'Compendium.', 'Compendium.sys.monsters', 'Actor.abc', 'Compendium.sys.monsters.Actor.nope', '__proto__'])('knows no entry %j', async (at) => {
  await expect(library.read({ entry: at, page: 1 })).rejects.toThrow(Rejection);
});

it('sees what was added to a compendium of the world later', async () => {
  const pages = [page('Old', 'x')];
  const notes = pack('world.notes', 'JournalEntry', [journal('Notes', ...pages)]);
  notes.getDocuments.mockImplementation(() => Promise.resolve([journal('Notes', ...pages)]));
  const own = createLibrary({ packs: () => [notes] as never, unticked: () => [] });
  expect((await own.search({ query: 'new', page: 1 })).total).toBe(0);
  pages.push(page('New', 'y'));
  own.changed('world.notes');
  expect((await own.search({ query: 'new', page: 1 })).total).toBe(1);
});
