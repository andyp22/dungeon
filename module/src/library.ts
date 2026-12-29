import { type CommandArgs, type CommandData, type CompendiumHit, LIMITS, clip } from '@dungeon/shared';
import { children, describe, paginate } from './compendium-text';
import { Rejection } from './rejection';

const DEEP = new Set(['JournalEntry', 'Adventure']);

/** The same words whether there is no such entry, no such compendium, or one the user has closed. */
const unknownEntry = () => new Rejection('There is no such compendium entry');

type Rules = CompendiumHit['rules'];

/** The rules a whole compendium is for. In 5.2.5 `dnd5e` says so with a source book, or only in the name. */
function packRules({ collection, metadata }: FoundryPack): Rules {
  const book = metadata.flags?.dnd5e?.sourceBook ?? '';
  if (book === 'SRD 5.1') return '2014';
  if (book === 'SRD 5.2') return '2024';
  if (metadata.packageName === 'dnd5e') return collection.endsWith('24') ? '2024' : '2014';
  return null;
}
const RULES_ORDER: Record<string, number> = { 2014: 0, null: 1, 2024: 2 };
const WANTED = { Actor: 'a creature', Scene: 'a scene', RollTable: 'a table' };
/** Entries for other rules than this game's come after all others, so that they never hide one. */
const isLater = (rules: Rules) => Number(rules === '2024');

interface Row extends CompendiumHit {
  /** The name of the entry itself, in lower case, without those it is inside. */
  own: string;
  kind: string;
}

/** A monster's numbers, as `dnd5e` 5.2.5 keeps them. Only the rating is stored; the experience is worked out. */
interface Monster {
  details?: { cr?: number | null; xp?: { value?: number | null } };
}
/**
 * Foundry 13.351 gives the actors inside an Adventure no class of the system, so nothing that `dnd5e`
 * works out is there: no armour class, saves, attack bonuses or experience. One built from the same
 * data has them, and is only in memory.
 */
const prepared = (pack: FoundryPack, kind: string, document: FoundryDocument) =>
  pack.documentName === 'Adventure' && kind === 'Actor' ? new CONFIG.Actor.documentClass(document.toObject()) : document;
const given = <Key extends string>(key: Key, value: number | null | undefined) => (typeof value === 'number' ? ({ [key]: value } as Record<Key, number>) : {});
const systemOf = (document: FoundryDocument) => (document as unknown as { system?: Monster }).system;

const row = (pack: FoundryPack, kind: string, entry: string, path: string[], type: string | undefined, rules: Rules, cr?: number | null): Row => ({
  ...given('cr', cr),
  entry: clip(entry, LIMITS.name),
  name: clip(path.join(' > '), LIMITS.name),
  type: clip((kind === 'Actor' || kind === 'Item') && type ? type : kind, LIMITS.name),
  compendium: pack.collection,
  rules,
  own: (path.at(-1) ?? '').toLowerCase(),
  kind,
});

function* rowsOf(pack: FoundryPack, kind: string, entry: string, above: string[], document: FoundryDocument, rules: Rules): Generator<Row> {
  const path = [...above, document.name ?? ''];
  yield row(pack, kind, entry, path, document.type, rules, systemOf(document)?.details?.cr);
  for (const child of children(document, kind)) {
    yield* rowsOf(pack, child.kind, `${entry}.${child.kind}.${child.document._id}`, path, child.document, rules);
  }
}

/**
 * Reads the compendiums of the world. What the user has unticked is left out before anything else
 * happens, at every call, so it cannot be told from what does not exist. Nothing is imported,
 * shown or logged. Checked against 13.351, where the names in every compendium are already here.
 */
export function createLibrary({ packs, unticked }: { packs: () => Iterable<FoundryPack>; unticked: () => string[] }) {
  /** The names inside journals and adventures, which take a while to load. */
  const deep = new Map<string, Promise<Row[]>>();

  const open = () => {
    const closed = new Set(unticked());
    return [...packs()].filter(({ collection }) => !closed.has(collection));
  };

  async function rows(pack: FoundryPack): Promise<Row[]> {
    const { collection, documentName: kind } = pack;
    const rules = packRules(pack);
    const at = (id: string) => `Compendium.${collection}.${kind}.${id}`;
    if (DEEP.has(kind)) {
      let loading = deep.get(collection);
      if (!loading) {
        loading = pack.getDocuments().then((documents) => documents.flatMap((document) => [...rowsOf(pack, kind, at(document._id ?? ''), [], document, rules)]));
        deep.set(collection, loading);
      }
      try {
        return await loading;
      } catch {
        // One broken compendium must not hide the others. Its top names are still known.
        deep.delete(collection);
      }
    } else if (kind === 'Actor') {
      await pack.getIndex({ fields: ['system.details.cr', 'system.source.rules'] }).catch(() => {});
    } else if (rules === null && kind === 'Item') {
      await pack.getIndex({ fields: ['system.source.rules'] }).catch(() => {});
    }
    return [...pack.index].map(({ _id, name, type, system }) => {
      const own = system?.source?.rules;
      return row(pack, kind, at(_id), [name], type, rules ?? (own === '2014' || own === '2024' ? own : null), system?.details?.cr);
    });
  }

  async function find(entry: string): Promise<{ pack: FoundryPack; document: FoundryDocument; kind: string; name: string; entry: string }> {
    const [, collection, rest] = /^Compendium\.([^.]+\.[^.]+)\.(.+)$/.exec(entry) ?? [];
    const pack = open().find((candidate) => candidate.collection === collection);
    if (!pack || !rest) throw unknownEntry();
    const path = rest.split('.');
    // Older links leave the type out.
    if (path.length % 2) path.unshift(pack.documentName);
    let [kind = '', id = ''] = path;
    if (kind !== pack.documentName) throw unknownEntry();
    const top = await pack.getDocument(id).catch(() => null);
    if (!top) throw unknownEntry();
    let document: FoundryDocument = top;
    const names = [document.name ?? ''];
    for (let i = 2; i < path.length; i += 2) {
      [kind = '', id = ''] = path.slice(i, i + 2);
      const child: { document: FoundryDocument } | undefined = children(document, path[i - 2] ?? '').find(
        (candidate) => candidate.kind === kind && candidate.document._id === id,
      );
      if (!child) throw unknownEntry();
      document = child.document;
      names.push(document.name ?? '');
    }
    return { pack, document, kind, name: names.join(' > '), entry: `Compendium.${collection}.${path.join('.')}` };
  }

  return {
    list(page: number): CommandData<'list_compendiums'> {
      const all = open().map((pack) => ({
        id: clip(pack.collection, LIMITS.name), title: clip(pack.title, LIMITS.name), type: pack.documentName, entries: pack.index.size, rules: packRules(pack),
      }));
      return { compendiums: all.slice((page - 1) * LIMITS.hits, page * LIMITS.hits), pages: Math.max(1, Math.ceil(all.length / LIMITS.hits)) };
    },

    async search({ query, type, compendium, page }: CommandArgs<'search_compendium'>): Promise<CommandData<'search_compendium'>> {
      const wanted = query.trim().toLowerCase();
      const words = wanted.split(/\s+/).filter(Boolean);
      const found: { row: Row; score: number }[] = [];
      for (const pack of open()) {
        if (compendium !== undefined && pack.collection !== compendium) continue;
        for (const candidate of await rows(pack)) {
          if (!words.every((word) => candidate.own.includes(word))) continue;
          if (type !== undefined && ![candidate.kind, candidate.type].some((name) => name.toLowerCase() === type.toLowerCase())) continue;
          found.push({ row: candidate, score: candidate.own === wanted ? 0 : candidate.own.startsWith(wanted) ? 1 : 2 });
        }
      }
      found.sort(
        (a, b) =>
          isLater(a.row.rules) - isLater(b.row.rules) ||
          a.score - b.score ||
          a.row.name.localeCompare(b.row.name, 'en') ||
          (RULES_ORDER[String(a.row.rules)] ?? 0) - (RULES_ORDER[String(b.row.rules)] ?? 0) ||
          a.row.entry.localeCompare(b.row.entry, 'en'),
      );
      return {
        hits: found
          .slice((page - 1) * LIMITS.hits, page * LIMITS.hits)
          .map(({ row: { entry, name, type: kind, compendium: from, rules, cr } }) => ({ entry, name, type: kind, compendium: from, rules, ...given('cr', cr) })),
        total: found.length,
        pages: Math.max(1, Math.ceil(found.length / LIMITS.hits)),
      };
    },

    async read({ entry, page }: CommandArgs<'read_compendium'>): Promise<CommandData<'read_compendium'>> {
      const { pack, document: held, kind, name, entry: at } = await find(entry);
      const document = prepared(pack, kind, held);
      const { pages, contents } = paginate(describe(document, kind, at), LIMITS.pageText);
      const text = pages[page - 1];
      if (text === undefined) throw new Rejection(`That entry has ${pages.length} pages`);
      const own = (document.toObject().system as { source?: { rules?: string } } | undefined)?.source?.rules;
      const { entry: id, name: title, type, compendium } = row(pack, kind, at, [name], document.type, null);
      const details = systemOf(document)?.details;
      return {
        entry: id, name: title, type, compendium,
        ...given('cr', details?.cr),
        // A character's experience is what it has earned, not what defeating it gives.
        ...given('xp', document.type === 'npc' ? details?.xp?.value : undefined),
        rules: packRules(pack) ?? (own === '2014' || own === '2024' ? own : null),
        text,
        page,
        pages: pages.length,
        ...(page === 1 && pages.length > 1 && contents.length > 1 && {
          contents: contents.slice(0, LIMITS.sections).map(({ name: part, page: from }) => ({ name: clip(part, LIMITS.name), page: from })),
        }),
      };
    },

    /** An item a character can carry. */
    async item(entry: string): Promise<FoundryDocument> {
      const { document, kind } = await find(entry);
      const { system } = document as unknown as { system?: object };
      if (kind !== 'Item' || !system || !('quantity' in system)) throw new Rejection('That entry is not an item a character can carry');
      return document;
    },

    /** A creature or a scene to bring into the world, or a table to roll. */
    async entry(entry: string, wanted: keyof typeof WANTED): Promise<{ document: FoundryDocument; entry: string }> {
      const { document, kind, entry: at } = await find(entry);
      if (kind !== wanted) throw new Rejection(`That entry is not ${WANTED[wanted]}`);
      return { document, entry: at };
    },

    /** Call it when a compendium has changed. */
    changed: (collection: string) => void deep.delete(collection),
  };
}

export type Library = ReturnType<typeof createLibrary>;
