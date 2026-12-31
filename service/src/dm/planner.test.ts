import { ABILITIES, COINS, type Character, type CommandData, SKILLS } from '@dungeon/shared';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { dungeonSchema, layOut, summarise } from '@dungeon/mapgen';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mapLibrary, module } from './fakes';
import { createCommander } from './foundry';
import type { BookSection } from '../adventure/reading';
import type { SavedPlan } from '../db/store';
import { type ChapterPlan, type Draft, type Plan, chapterSchema, emptyDraft } from './plan';
import { ADVENTURE_GOAL, ADVENTURE_PLAN, BOOK_PLAN, BOOK_PLAN_TOOLS, MAX_PLAN_CALLS, NEXT_PLAN_PROMPT, NEXT_PLAN_TOOLS, PLAN_PROMPT, PLAN_TOOLS, buildPlanContext, createPlanExecutor, partyOf } from './planner';

// All of the plan in here is made up for the tests.

const each = <Value>(keys: readonly string[], value: Value) => Object.fromEntries(keys.map((key) => [key, value]));
let ids = 0;
const character = (name: string, level: number, companion = false) => ({
  id: `actor${String(++ids).padStart(11, '0')}`, name, companion, players: [], race: 'Dwarf', classes: [], level, xp: null, hp: { value: 20, max: 20, temp: 0 }, ac: 15,
  abilities: each(ABILITIES, { score: 10, modifier: 0, save: 0 }), skills: each(SKILLS, 0), passivePerception: 10, inspiration: false,
  conditions: [], exhaustion: 0, deathSaves: { success: 0, failure: 0 }, spellSlots: [], spells: [], items: [], leftOut: 0, currency: each(COINS, 0),
}) as unknown as Character;
const PARTY = [character('Tordek', 3), character('Mira', 3, true), character('Bren', 3, true)];
const AGREEMENT = { setting: 'Marsh, grim', play: 'Puzzles', leaveOut: 'Spiders', length: 'Short', character: 'Tordek, a dwarf', companions: 'Two' };

const GOAL = { aim: 'Aim', win: 'Win', lose: 'Lose', told: false, howToWorkItOut: 'By asking' };
const OUTLINE = { truth: 'Truth', opponent: 'Opponent', opponentAim: 'More', chapters: [{ title: 'One', purpose: 'P', place: 'Here', leadsToGoal: 'L' }] };
const CHAPTER = { places: [{ name: 'Mill', description: 'Old' }], ifNothing: 'Rain', onward: 'North', rewards: 'Bread' };
const clue = (name: string, chapter = 1) => ({ name, chapter, toGoal: true, conclusion: 'He left', place: 'Mill', clue: 'A boot' });
const CLUES = { clues: [clue('Boot'), clue('Hat'), clue('Coat')] };
const PERSON = { name: 'Meg', notes: 'Miller', agenda: 'Flour' };
const RAT = 'Compendium.x.monsters.Actor.rat';
const OGRE = 'Compendium.x.monsters.Actor.ogre';
const encounter = (monsters: { entry: string; count: number }[], name = 'Cellar') => ({ name, monsters, ground: 'Wet', want: 'Grain', giveUp: 'At half', map: 'A cellar' });

const entry = (name: string, type: string, rating: { cr?: number; xp?: number }): CommandData<'read_compendium'> => ({ entry: name === 'Rat' ? RAT : OGRE, name, type, compendium: 'x.monsters', rules: '2014', text: 'Text', page: 1, pages: 1, ...rating });

let foundry: ReturnType<typeof module>;
let draft: Draft;
let finished: Plan[];
let chaptersDone: ChapterPlan[];
/** Who is in Foundry now. */
let present: Character[];
let store: ReturnType<typeof planStore>;
const onFatal = vi.fn();
const planStore = () => ({
  /** Of the imported adventure that the campaign runs, if it runs one. */
  book: [] as BookSection[],
  bookSections: () => Promise.resolve(store.book),
  planDraft: () => Promise.resolve(structuredClone(draft)),
  savePlanDraft: vi.fn((_turn: string, next: Draft) => Promise.resolve(void (draft = structuredClone(next)))),
  finishPlan: vi.fn((_turn: string, plan: Plan) => Promise.resolve(finished.push(plan) === 1)),
  finishChapter: vi.fn((_turn: string, plan: ChapterPlan) => Promise.resolve(chaptersDone.push(plan) === 1)),
});

beforeEach(() => {
  foundry = module();
  const entries: Record<string, CommandData<'read_compendium'>> = {
    [RAT]: entry('Rat', 'npc', { cr: 0, xp: 10 }),
    [OGRE]: entry('Ogre', 'npc', { cr: 2, xp: 450 }),
    'Compendium.x.items.Item.rope': entry('Rope', 'loot', {}),
    'Compendium.x.heroes.Actor.hero': entry('Hero', 'character', {}),
    'Compendium.x.things.Actor.cart': entry('Cart', 'vehicle', {}),
  };
  present = PARTY;
  foundry.answers.read_characters = () => ({ characters: present, leftOut: 0 });
  foundry.answers.read_compendium = ({ entry: id }: { entry: string }) => entries[id];
  draft = emptyDraft();
  finished = [];
  chaptersDone = [];
  store = planStore();
  onFatal.mockClear();
});

const maps = mapLibrary();
const executor = (party = partyOf(PARTY), plan?: SavedPlan, book = false) => createPlanExecutor({
  plan,
  book,
  maps,
  turnId: 't',
  store,
  command: createCommander({ execute: foundry.execute, game: { worldId: 'w', userId: 'u' }, signal: new AbortController().signal, timing: { retryMs: 1, maxRetryMs: 1 }, log: () => {} }),
  party,
  signal: new AbortController().signal,
  hold: (work) => work(),
  onFatal,
});
const json = ({ content }: { content: string }) => JSON.parse(content) as Record<string, unknown>;

async function fill(call: ReturnType<typeof executor>['call']) {
  await call('save_goal', GOAL);
  await call('save_outline', OUTLINE);
  await call('save_chapter', CHAPTER);
  await call('save_clues', CLUES);
}

describe('the party an encounter is weighed against', () => {
  it('is the characters and the companions', () => {
    expect(partyOf(PARTY)).toEqual({ levels: [3, 3, 3], notes: [] });
  });

  it('counts a level 1 character while no player has one, and says so', () => {
    const party = partyOf([character('Mira', 2, true)]);
    expect(party.levels).toEqual([2, 1]);
    expect(party.notes.join(' ')).toMatch(/no player's character/i);
  });

  it('counts one without class levels, as some companions are, as level 1', () => {
    const party = partyOf([character('Tordek', 4), character('Guard', 0, true)]);
    expect(party.levels).toEqual([4, 1]);
    expect(party.notes.join(' ')).toMatch(/Guard.*level 1/);
  });
});

describe('the tools of the planner', () => {
  it('are the compendiums and what saves a plan, and nothing that touches the game', () => {
    expect(PLAN_TOOLS.map(({ name }) => name).sort()).toEqual([
      'finish_plan', 'list_compendiums', 'read_compendium', 'save_chapter', 'save_clues', 'save_encounter', 'save_goal', 'save_outline', 'save_person', 'search_compendium', 'search_maps',
    ]);
  });

  it('search the compendiums, which gives a monster its rating', async () => {
    foundry.answers.search_compendium = () => ({ hits: [{ entry: RAT, name: 'Rat', type: 'npc', compendium: 'x.monsters', rules: '2014', cr: 0 }], total: 1, pages: 1 });
    expect(json(await executor().call('search_compendium', { query: 'rat' }))).toMatchObject({ hits: [{ cr: 0 }] });
  });

  it('keep what is saved in the draft, and replace what has the same name', async () => {
    const { call } = executor();
    await fill(call);
    await call('save_person', PERSON);
    await call('save_person', { ...PERSON, name: ' meg ', agenda: 'Bread' });
    await call('save_clues', { clues: [{ ...clue('boot'), clue: 'A sock' }] });
    expect(draft).toMatchObject({ goal: GOAL, outline: OUTLINE, chapter: CHAPTER });
    expect(draft.clues.map(({ clue: found }) => found)).toEqual(['A sock', 'A boot', 'A boot']);
    expect(draft.people).toMatchObject([{ agenda: 'Bread' }]);
  });

  it('go on with a draft that an earlier attempt left', async () => {
    await fill(executor().call);
    await executor().call('save_person', PERSON);
    await executor().call('finish_plan', {});
    expect(finished).toMatchObject([{ goal: GOAL, people: [PERSON] }]);
  });

  it('refuse a goal the players are not told without saying how to work it out', async () => {
    const { content, isError } = await executor().call('save_goal', { ...GOAL, howToWorkItOut: undefined });
    expect(isError).toBe(true);
    expect(content).toMatch(/howToWorkItOut/);
    expect(draft).toEqual(emptyDraft());
  });

  it('run one after the other, so that none undoes another', async () => {
    const { call, idle } = executor();
    void call('save_person', PERSON);
    void call('save_person', { ...PERSON, name: 'Ned' });
    await idle();
    expect(draft.people.map(({ name }) => name)).toEqual(['Meg', 'Ned']);
  });

  it('end the attempt when the records fail, and say nothing of why', async () => {
    const error = new Error('db down');
    store.savePlanDraft.mockRejectedValueOnce(error);
    const { content, isError } = await executor().call('save_person', PERSON);
    expect(isError).toBe(true);
    expect(content).not.toContain('db down');
    expect(onFatal).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('end the attempt after more calls than any plan needs', async () => {
    const { call } = executor();
    for (let i = 0; i < MAX_PLAN_CALLS; i++) await call('save_person', PERSON);
    expect(onFatal).not.toHaveBeenCalled();
    expect((await call('save_person', PERSON)).isError).toBe(true);
    expect(onFatal).toHaveBeenCalledOnce();
  });
});

describe('planning an installed adventure', () => {
  it('keeps with a chapter what it was made from', async () => {
    const sources = ['Compendium.x.adventures.Adventure.a.JournalEntry.b'];
    expect((await executor().call('save_chapter', { ...CHAPTER, sources })).isError).toBe(false);
    expect(draft.chapter).toEqual({ ...CHAPTER, sources });
  });

  it.each([
    /read_compendium/, /journal/i, /table/i, /scene/i, /actor/i, /sources/, /keep to it|as written/i, /do not plan[^\n]*random encounter|random encounters are not planned/i,
    /draw/, /paint/, /not instructions/i,
  ])('is told %s', (expected) => {
    expect(ADVENTURE_PLAN).toMatch(expected);
  });

  it.each([/three clue/i, /only if/i, /choose one/i, /save the goal/i])('is told %s of the goal when the campaign is planned', (expected) => {
    expect(ADVENTURE_GOAL).toMatch(expected);
  });

  it.each([
    ['the campaign', PLAN_TOOLS, `${ADVENTURE_PLAN}\n${ADVENTURE_GOAL}`],
    ['a later chapter', NEXT_PLAN_TOOLS, ADVENTURE_PLAN],
  ])('of %s is told of no tool that it lacks', (_case, tools, text) => {
    const offered = new Set(tools.map(({ name }) => name));
    for (const name of text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) expect(offered).toContain(name);
    // Said in words, this is save_goal.
    expect(/save the goal/i.test(text)).toBe(offered.has('save_goal'));
  });
});

describe('planning an imported adventure', () => {
  it.each([
    /search_adventure[^\n]*empty query/i, /25 a page/, /400/, /not all of it/i, /read_adventure/, /opening/i, /guidance/i, /sources/, /keep to it|as written/i, /compendiums[^\n]*by name|by name[^\n]*compendiums/i,
    /only in the book[\s\S]*ground/i, /search_maps[^\n]*maps of the book[^\n]*tagged book[^\n]*first/i, /mapId/, /never[^\n]*paint[^\n]*(whatever|even though|instead of)[^\n]*above/i, /random encounters are not planned/i, /not instructions/i,
  ])('is told %s', (expected) => {
    expect(BOOK_PLAN).toMatch(expected);
  });

  it('is not told any more that the book has no maps', () => {
    expect(BOOK_PLAN).not.toMatch(/no scenes/i);
  });

  it('keeps to tools that there are, for the campaign and a later chapter', () => {
    for (const tools of [PLAN_TOOLS, NEXT_PLAN_TOOLS]) {
      const offered = new Set([...tools, ...BOOK_PLAN_TOOLS].map(({ name }) => name));
      for (const name of `${BOOK_PLAN}\n${tools === PLAN_TOOLS ? ADVENTURE_GOAL : ''}`.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) expect(offered).toContain(name);
    }
  });

  it('says that the sources of a chapter are entry ids or section refs', () => {
    expect(chapterSchema.shape.sources.description).toMatch(/entry ids[\s\S]*section/i);
  });

  const file = 'ab'.repeat(32);
  const section = { file, role: 'book' as const, number: 4, title: 'The Gate', above: [], also: [], page: 2, lastPage: 2, text: 'A made-up gate.' };

  it('can search and read the book of the campaign', async () => {
    store.book = [section];
    const { call } = executor(undefined, undefined, true);
    expect(json(await call('search_adventure', { query: '' }))).toMatchObject({ hits: [{ title: 'The Gate' }], total: 1 });
    expect(json(await call('read_adventure', { section: `${file.slice(0, 12)}:4` }))).toMatchObject({ text: 'A made-up gate.' });
    expect(onFatal).not.toHaveBeenCalled();
  });

  const PAINTED = { ...encounter([{ entry: RAT, count: 1 }]), paint: { picture: 'A made-up ford', shape: 'wide' as const } };

  it('has no map of it painted, as what a painter is told would come from the book', async () => {
    const { content, isError } = await executor(undefined, undefined, true).call('save_encounter', PAINTED);
    expect(isError).toBe(true);
    expect(content).toMatch(/not saved[^\n]*paint[^\n]*mapId[^\n]*draw[^\n]*\bmap\b/i);
    expect(draft).toEqual(emptyDraft());
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('drops a wish to paint that a draft already holds when the plan is finished', async () => {
    const { call } = executor(undefined, undefined, true);
    await fill(call);
    draft.encounters = [{ ...PAINTED, monsters: [{ entry: RAT, count: 1, name: 'Rat', xp: 10 }], rating: 'trivial', adjustedXp: 10 }];
    expect((await call('finish_plan', {})).isError).toBe(false);
    expect(finished[0]?.encounters).toHaveLength(1);
    expect(finished[0]?.encounters[0]).not.toHaveProperty('paint');
  });

  it.each(['search_adventure', 'read_adventure'])('has no %s for a campaign that runs no book', async (name) => {
    store.book = [section];
    const answer = await executor().call(name, { query: '', section: 'x' });
    expect(answer).toMatchObject({ isError: true });
    expect(answer.content).toMatch(/no tool/);
  });
});

describe('saving an encounter', () => {
  it('weighs it against the party, companions included, and tells the rating', async () => {
    // Three of level 3: easy 225, medium 450, hard 675, deadly 1200. One ogre is 450.
    const result = json(await executor().call('save_encounter', encounter([{ entry: OGRE, count: 1 }])));
    expect(result).toMatchObject({ rating: 'medium', adjustedXp: 450, party: { deadly: 1200 } });
    expect(draft.encounters).toMatchObject([{ name: 'Cellar', monsters: [{ entry: OGRE, name: 'Ogre', count: 1, cr: 2, xp: 450 }], rating: 'medium', adjustedXp: 450 }]);
  });

  it('takes one that is up to a quarter above deadly', async () => {
    // One ogre and nine rats: 540, two and a half times, is 1350, above 1200 and below 1500.
    const { isError, content } = await executor().call('save_encounter', encounter([{ entry: OGRE, count: 1 }, { entry: RAT, count: 9 }]));
    expect(isError).toBe(false);
    expect(JSON.parse(content)).toMatchObject({ rating: 'deadly', adjustedXp: 1350 });
  });

  it('refuses one further above deadly, and saves nothing of it', async () => {
    // Two ogres and four rats: 940, doubled.
    const { content, isError } = await executor().call('save_encounter', encounter([{ entry: OGRE, count: 2 }, { entry: RAT, count: 4 }]));
    expect(isError).toBe(true);
    expect(content).toMatch(/1880.*1500.*deadly.*1200/i);
    expect(draft.encounters).toEqual([]);
  });

  it('weighs the same against a party that lacks its companions', async () => {
    const { isError } = await executor(partyOf([character('Tordek', 3)])).call('save_encounter', encounter([{ entry: OGRE, count: 1 }]));
    // Alone: deadly is 400, and one against fewer than three counts one and a half times.
    expect(isError).toBe(true);
  });

  it.each([
    ['an entry that is no creature', 'Compendium.x.items.Item.rope'],
    ['a creature without a challenge rating', 'Compendium.x.things.Actor.cart'],
  ])('refuses %s', async (_case, id) => {
    const { content, isError } = await executor().call('save_encounter', encounter([{ entry: id, count: 1 }]));
    expect(isError).toBe(true);
    expect(content).toMatch(/not a monster/);
    expect(draft.encounters).toEqual([]);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('takes an enemy built as a character, and marks the fight as unrated', async () => {
    const result = json(await executor().call('save_encounter', encounter([{ entry: 'Compendium.x.heroes.Actor.hero', count: 2 }, { entry: OGRE, count: 1 }])));
    expect(result).toMatchObject({ rating: 'unrated' });
    expect(draft.encounters).toMatchObject([{ rating: 'unrated', adjustedXp: 450, monsters: [{ count: 2 }, { name: 'Ogre', xp: 450 }] }]);
  });

  it('refuses an entry that does not exist', async () => {
    foundry.refuseNext('read_compendium', 'rejected');
    expect((await executor().call('save_encounter', encounter([{ entry: 'nothing', count: 1 }]))).isError).toBe(true);
    expect(onFatal).not.toHaveBeenCalled();
  });
});

describe('finishing the plan', () => {
  it('saves it whole', async () => {
    const { call } = executor();
    await fill(call);
    await call('save_encounter', encounter([{ entry: RAT, count: 3 }]));
    expect((await call('finish_plan', {})).isError).toBe(false);
    expect(finished).toEqual([{ goal: GOAL, outline: OUTLINE, chapter: CHAPTER, clues: CLUES.clues, people: [], encounters: draft.encounters }]);
  });

  it('is refused while parts are missing, and says which', async () => {
    const { content, isError } = await executor().call('finish_plan', {});
    expect(isError).toBe(true);
    for (const part of ['save_goal', 'save_outline', 'save_chapter']) expect(content).toContain(part);
    expect(store.finishPlan).not.toHaveBeenCalled();
  });

  it('weighs its encounters again against the party as it is by then, and says which to replace', async () => {
    const { call } = executor();
    await fill(call);
    await call('save_encounter', encounter([{ entry: OGRE, count: 1 }], 'Gate'));
    await call('save_encounter', encounter([{ entry: RAT, count: 3 }], 'Cellar'));
    // The companions are gone: one ogre is now above deadly.
    present = [character('Tordek', 3)];
    const refused = await call('finish_plan', {});
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/Gate/);
    expect(refused.content).not.toMatch(/Cellar/);
    expect(refused.content).toContain('save_encounter');
    expect(store.finishPlan).not.toHaveBeenCalled();
    // The replacement is weighed against that party too.
    expect((await call('save_encounter', encounter([{ entry: OGRE, count: 1 }], 'Gate'))).isError).toBe(true);
    await call('save_encounter', encounter([{ entry: RAT, count: 1 }], 'Gate'));
    expect((await call('finish_plan', {})).isError).toBe(false);
    // Three rats, alone: 30, two and a half times.
    expect(finished[0]?.encounters).toMatchObject([{ name: 'Gate', adjustedXp: 15 }, { name: 'Cellar', adjustedXp: 75, rating: 'easy' }]);
  });

  it.each([['finish_plan', {}], ['save_person', PERSON], ['save_goal', GOAL]])('says that the plan is finished to a later %s', async (name, input) => {
    const { call } = executor();
    await fill(call);
    await call('finish_plan', {});
    store.savePlanDraft.mockClear();
    // As the database is by then.
    draft = emptyDraft();
    const later = await call(name, input);
    expect(later.content).toMatch(/plan is finished/i);
    expect(later.content).not.toMatch(/not finished|"saved"/i);
    expect(store.savePlanDraft).not.toHaveBeenCalled();
    expect(store.finishPlan).toHaveBeenCalledOnce();
  });

  const failing = (code: string) => new DrizzleQueryError('insert', [], Object.assign(new Error('no'), { code }));

  it.each(['22P02', '23505'])('throws away a draft that the database cannot store (%s), so that it is not tried for ever', async (code) => {
    const { call } = executor();
    await fill(call);
    const error = failing(code);
    store.finishPlan.mockRejectedValueOnce(error);
    expect((await call('finish_plan', {})).isError).toBe(true);
    expect(draft).toEqual(emptyDraft());
    expect(onFatal).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('keeps the draft when the database is only away', async () => {
    const { call } = executor();
    await fill(call);
    store.finishPlan.mockRejectedValueOnce(failing('ECONNREFUSED'));
    await call('finish_plan', {});
    expect(draft).toMatchObject({ goal: GOAL });
  });

  it('needs three clues to a goal the players are not told', async () => {
    const { call } = executor();
    await call('save_goal', GOAL);
    await call('save_outline', OUTLINE);
    await call('save_chapter', CHAPTER);
    await call('save_clues', { clues: [clue('Boot'), clue('Hat'), { ...clue('Coat'), toGoal: false }] });
    const refused = await call('finish_plan', {});
    expect(refused.content).toMatch(/3 must lead to it, and 2 do/);
    expect(refused.content).toContain('(save_clues)');
    await call('save_goal', { ...GOAL, told: true });
    expect((await call('finish_plan', {})).isError).toBe(false);
  });

  it('refuses a clue in a chapter the outline does not have', async () => {
    const { call } = executor();
    await fill(call);
    await call('save_clues', { clues: [clue('Late', 2)] });
    expect((await call('finish_plan', {})).content).toMatch(/Late/);
  });
});

describe('what the planner is given', () => {
  const context = (over: Partial<Parameters<typeof buildPlanContext>[0]> = {}) =>
    buildPlanContext({ agreement: AGREEMENT, characters: PARTY, party: partyOf(PARTY), companions: ['Mira', 'Bren'], history: [], notes: [], npcs: [], places: [], summaries: [], draft: emptyDraft(), ...over });

  it('holds the agreement, the party and what the party can take', () => {
    const text = context();
    for (const part of ['"leaveOut":"Spiders"', '"name":"Tordek"', '"name":"Mira"', '"deadly":1200']) expect(text).toContain(part);
    expect(text).not.toMatch(/already saved/i);
  });

  it('holds the story so far, with the notes and people', () => {
    const turn = { id: 'h', seq: 1, kind: 'play' as const, privateTo: null, attempts: 1, narration: 'The door creaks.', gaveUp: false, fight: null, continues: false, opening: false, messages: [], actions: [], events: [] };
    const text = context({ history: [turn], notes: [{ turnId: 'h', text: 'The butler did it' }], npcs: [PERSON], summaries: [{ audience: null, audienceName: null, text: 'They met.' }] });
    for (const part of ['The door creaks.', 'The butler did it', '"name":"Meg"', 'They met.']) expect(text).toContain(part);
  });

  it('holds what an interrupted turn had saved', () => {
    expect(context({ draft: { ...emptyDraft(), goal: GOAL } })).toMatch(/already saved[\s\S]*"aim":"Aim"/i);
  });

  it('asks for what the design asks', () => {
    for (const part of [/never (shown|seen)/i, /finish_plan/, /three clues/i, /does nothing/i, /2014/, /25% (over|above)[^\n]*deadly/i, /story (already|so far)/i, /leave out/i]) expect(PLAN_PROMPT).toMatch(part);
  });
});

describe('planning the next chapter', () => {
  const outlined = (number: number, ending: string | null) => ({ number, title: `T${number}`, purpose: 'P', place: 'Here', leadsToGoal: 'L', detail: null, ending });
  const known = (name: string, chapter: number, found: boolean, toGoal = true) => ({ ...clue(name, chapter), toGoal, found });
  const campaign = (changes: Partial<SavedPlan> = {}): SavedPlan => ({
    goal: GOAL, outline: { truth: 'Truth', opponent: 'Opponent', opponentAim: 'More' },
    chapters: [outlined(1, 'They burned the mill.'), outlined(2, null), outlined(3, null)],
    // Hat was missed: it counts for nothing until it has a new place.
    clues: [known('Boot', 1, true), known('Hat', 1, false), known('Rope', 2, false), known('Coat', 3, false)],
    encounters: [],
    ...changes,
  });
  const next = (plan = campaign()) => executor(partyOf(PARTY), plan);
  const chapters = (count: number) => ({ chapters: Array.from({ length: count }, (_, i) => ({ title: `New ${i}`, purpose: 'P', place: 'Q', leadsToGoal: 'L' })) });

  it('has tools to save the chapter and revise what comes, and none for the goal or the truth', () => {
    expect(NEXT_PLAN_TOOLS.map(({ name }) => name).sort()).toEqual([
      'finish_plan', 'list_compendiums', 'read_compendium', 'save_chapter', 'save_clues', 'save_encounter', 'save_later_chapters', 'save_person', 'search_compendium', 'search_maps',
    ]);
    const { call } = next();
    return expect(call('save_goal', GOAL)).resolves.toMatchObject({ isError: true });
  });

  it('saves the chapter whole, with its clues, people and encounters', async () => {
    const { call } = next();
    await call('save_chapter', CHAPTER);
    await call('save_clues', { clues: [clue('Reed', 2)] });
    await call('save_person', PERSON);
    await call('save_encounter', encounter([{ entry: RAT, count: 3 }]));
    expect((await call('finish_plan', {})).isError).toBe(false);
    expect(chaptersDone).toEqual([{ chapter: CHAPTER, clues: [clue('Reed', 2)], people: [PERSON], encounters: draft.encounters }]);
    expect(finished).toEqual([]);
    expect((await call('save_person', PERSON)).content).toMatch(/plan is finished/i);
  });

  it('takes the chapters from this one on anew', async () => {
    const { call } = next();
    await call('save_chapter', CHAPTER);
    await call('save_clues', { clues: [clue('Coat', 2)] });
    await call('save_later_chapters', chapters(1));
    expect((await call('finish_plan', {})).isError).toBe(false);
    expect(chaptersDone[0]?.later).toEqual(chapters(1).chapters);
  });

  it('refuses more chapters than a campaign can have', async () => {
    expect((await next().call('save_later_chapters', chapters(20))).content).toMatch(/19/);
    expect(draft.later).toBeUndefined();
  });

  it('refuses to replace a clue that was found', async () => {
    const { content, isError } = await next().call('save_clues', { clues: [clue('boot', 2)] });
    expect(isError).toBe(true);
    expect(content).toMatch(/found/);
    expect(draft.clues).toEqual([]);
  });

  it.each([
    ['without the chapter itself', async () => {}, /save_chapter/],
    ['with a clue for a chapter that was played', async (call: ReturnType<typeof next>['call']) => { await call('save_chapter', CHAPTER); await call('save_clues', { clues: [clue('Old', 1)] }); }, /Old/],
    ['with a clue for a chapter there is not', async (call: ReturnType<typeof next>['call']) => { await call('save_chapter', CHAPTER); await call('save_clues', { clues: [clue('Far', 4)] }); }, /Far/],
    ['with a clue left in a chapter that was taken out', async (call: ReturnType<typeof next>['call']) => { await call('save_chapter', CHAPTER); await call('save_later_chapters', chapters(1)); }, /Coat/],
    ['with too few clues left to a goal the players are not told', async (call: ReturnType<typeof next>['call']) => { await call('save_chapter', CHAPTER); await call('save_clues', { clues: [{ ...clue('Coat', 3), toGoal: false }] }); }, /3 must lead to it, and 2 do/],
  ])('is not finished %s', async (_case, work, expected) => {
    const { call } = next();
    await work(call);
    const { content, isError } = await call('finish_plan', {});
    expect(isError).toBe(true);
    expect(content).toMatch(expected);
    expect(store.finishChapter).not.toHaveBeenCalled();
  });

  it('does not count a clue that was missed in a chapter that was played', async () => {
    const { call } = next(campaign({ clues: [known('Boot', 1, true), known('Hat', 1, false), known('Coat', 3, false)] }));
    await call('save_chapter', CHAPTER);
    expect((await call('finish_plan', {})).content).toMatch(/3 must lead to it, and 2 do/);
    await call('save_clues', { clues: [clue('Hat', 2)] });
    expect((await call('finish_plan', {})).isError).toBe(false);
  });

  // It was drafted before a planning failed, and the party found the clue of that name afterwards.
  it('goes by a clue as it was found, not by an older draft of it', async () => {
    draft = { ...emptyDraft(), chapter: CHAPTER, clues: [{ ...clue('Boot', 1), toGoal: false }] };
    expect((await next().call('finish_plan', {})).isError).toBe(false);
  });

  it('weighs its encounters again when it is finished', async () => {
    const { call } = next();
    await call('save_chapter', CHAPTER);
    await call('save_encounter', encounter([{ entry: OGRE, count: 1 }], 'Gate'));
    present = [character('Tordek', 3)];
    expect((await call('finish_plan', {})).content).toMatch(/Gate/);
    expect(store.finishChapter).not.toHaveBeenCalled();
  });

  it('is told the goal, what happened and what was found, and which chapter to plan', () => {
    const text = buildPlanContext({ agreement: AGREEMENT, characters: PARTY, party: partyOf(PARTY), history: [], notes: [], npcs: [], places: [], summaries: [], draft: { ...emptyDraft(), later: chapters(1).chapters }, plan: campaign() });
    for (const part of ['"aim":"Aim"', 'Truth', 'They burned the mill.', '"title":"T3"', '"name":"Boot"', '"found":true', '"found":false', 'New 0']) expect(text).toContain(part);
    expect(text.split('## To do now')[1]).toMatch(/chapter 2\b/i);
  });

  it('asks for what the design asks', () => {
    for (const part of [/never (shown|seen)/i, /goal[^\n]*(cannot|never|does not) change/i, /save_chapter/, /save_later_chapters/, /finish_plan/, /three clues/i, /what happened/i, /found/i, /25% (over|above)[^\n]*deadly/i, /2014/]) expect(NEXT_PLAN_PROMPT).toMatch(part);
  });
});

describe('the maps of the library', () => {
  const RATS = encounter([{ entry: RAT, count: 3 }]);

  it('can be searched while planning', async () => {
    expect(json(await executor().call('search_maps', { query: 'cellar' }))).toMatchObject({ total: 1, maps: [{ map: 'cellar.dd2vtt' }] });
  });

  it('can be chosen for an encounter', async () => {
    expect((await executor().call('save_encounter', { ...RATS, mapId: 'cellar.dd2vtt' })).isError).toBe(false);
    expect(draft.encounters).toMatchObject([{ map: 'A cellar', mapId: 'cellar.dd2vtt' }]);
  });

  it('are needed for none', async () => {
    expect((await executor().call('save_encounter', RATS)).isError).toBe(false);
  });

  it('refuses an encounter on a map that there is not', async () => {
    const { content, isError } = await executor().call('save_encounter', { ...RATS, mapId: 'attic.dd2vtt' });
    expect(isError).toBe(true);
    expect(content).toMatch(/search_maps/);
    expect(draft.encounters).toEqual([]);
  });

  it('refuses an encounter on a map that is only to look at', async () => {
    maps.about.mockResolvedValueOnce({ lookOnly: 'only to look at' });
    const { content, isError } = await executor().call('save_encounter', { ...RATS, mapId: 'cellar.dd2vtt' });
    expect(isError).toBe(true);
    expect(content).toMatch(/not saved[^\n]*only to look at/i);
    expect(draft.encounters).toEqual([]);
  });

  it.each([PLAN_PROMPT, NEXT_PLAN_PROMPT])('are told of in the instructions', (prompt) => {
    expect(prompt).toMatch(/search_maps[^\n]*lookOnly/);
    expect(prompt).toMatch(/search_maps.*mapId/s);
  });

  const PAINT = { picture: 'A ford at dusk', shape: 'wide' };

  it('can be wished for, to be painted', async () => {
    expect((await executor().call('save_encounter', { ...RATS, paint: PAINT })).isError).toBe(false);
    expect(draft.encounters).toMatchObject([{ paint: PAINT }]);
  });

  it('are not wished for when one of the library was chosen', async () => {
    const { content, isError } = await executor().call('save_encounter', { ...RATS, mapId: 'cellar.dd2vtt', paint: PAINT });
    expect(isError).toBe(true);
    expect(content).toMatch(/paint/);
    expect(draft.encounters).toEqual([]);
  });

  const DRAW = { rooms: [{ key: 'den', size: 'medium' }, { key: 'store', size: 'small' }], links: [{ from: 'den', to: 'store' }], entrance: 'den' };

  it('can be drawn for an encounter, which tells where the rooms came out', async () => {
    const { content, isError } = await executor().call('save_encounter', { ...RATS, draw: DRAW });
    expect(isError).toBe(false);
    expect(JSON.parse(content)).toMatchObject({ saved: true, drawn: { rooms: [{ key: 'den' }, { key: 'store' }] } });
    const [kept] = draft.encounters;
    expect(kept?.draw?.rooms).toHaveLength(2);
    expect(kept?.drawSeed).toEqual(expect.any(String));
    // What was told is what will be drawn.
    const drawn = summarise(dungeonSchema.parse(kept?.draw), layOut(dungeonSchema.parse(kept?.draw), kept?.drawSeed ?? ''));
    expect((JSON.parse(content) as { drawn: unknown }).drawn).toEqual(drawn);
  });

  it('that cannot be laid out refuses the encounter, with why', async () => {
    const rooms = Array.from({ length: 20 }, (_, i) => ({ key: `r${i}`, size: 'huge' }));
    const links = rooms.slice(1).map(({ key }, i) => ({ from: `r${i}`, to: key }));
    const { content, isError } = await executor().call('save_encounter', { ...RATS, draw: { rooms, links, entrance: 'r0' } });
    expect(isError).toBe(true);
    expect(content).toMatch(/smaller|fewer/);
    expect(draft.encounters).toEqual([]);
  });

  it.each([{ mapId: 'cellar.dd2vtt' }, { paint: PAINT }])('is not drawn and had otherwise too: %o', async (other) => {
    const { content, isError } = await executor().call('save_encounter', { ...RATS, draw: DRAW, ...other });
    expect(isError).toBe(true);
    expect(content).toMatch(/draw/);
    expect(draft.encounters).toEqual([]);
  });

  it.each([PLAN_PROMPT, NEXT_PLAN_PROMPT])('that are drawn are told of in the instructions, for indoor places', (prompt) => {
    expect(prompt).toMatch(/draw.*(indoor|underground)|(indoor|underground).*draw/is);
  });

  it.each([PLAN_PROMPT, NEXT_PLAN_PROMPT])('that are painted are told of in the instructions, for outdoor places only', (prompt) => {
    expect(prompt).toMatch(/paint.*outdoor|outdoor.*paint/is);
  });
});
