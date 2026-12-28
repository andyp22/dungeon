/**
 * Compendium entries carry writing for the Game Master, and an actor in the world is sent to every
 * player's client, whoever may open its sheet. The DM reads the entry in the compendium instead.
 * The fields are those of `dnd5e` 5.2.5.
 */
type Data = Record<string, unknown>;
const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const dataOf = (value: unknown): Data => (isData(value) ? value : {});
const listOf = (value: unknown): Data[] => (Array.isArray(value) ? value.filter(isData) : []);

/** `dnd5e` keeps rules in its flags. Those of other packages can hold anything. */
const rulesFlags = ({ flags }: Data): { flags: Data } => ({ flags: isData(flags) && flags.dnd5e !== undefined ? { dnd5e: flags.dnd5e } : {} });

const WRITING = ['ideal', 'bond', 'flaw', 'trait', 'appearance'];

/** Text without the sections that Foundry hides from players on the screen only. */
function openText(html: unknown): string {
  if (typeof html !== 'string') return '';
  if (!/secret/i.test(html)) return html;
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  for (const section of body.querySelectorAll('.secret')) section.remove();
  return body.innerHTML;
}

const openEffect = (effect: Data): Data => ({ ...effect, ...rulesFlags(effect), description: '' });

function openItem(item: Data): Data {
  const system = dataOf(item.system);
  const unidentified = dataOf(system.unidentified);
  const text = dataOf(system.description);
  const unknown = system.identified === false;
  return {
    ...item,
    ...rulesFlags(item),
    // What it really is would be in the data.
    ...(unknown && { name: typeof unidentified.name === 'string' && unidentified.name ? unidentified.name : 'Unidentified item' }),
    system: {
      ...system,
      ...(isData(system.description) && { description: { ...text, value: unknown ? '' : openText(text.value), chat: unknown ? '' : openText(text.chat) } }),
      ...(isData(system.unidentified) && { unidentified: { ...unidentified, description: openText(unidentified.description) } }),
    },
    effects: listOf(item.effects).map(openEffect),
  };
}

/** The data of an actor with its rules, and without what only the Game Master is to read. */
export function withoutSecrets(actor: Data): Data {
  const system = dataOf(actor.system);
  const details = dataOf(system.details);
  return {
    ...actor,
    ...rulesFlags(actor),
    system: {
      ...system,
      ...(isData(system.details) && {
        details: { ...details, ...(details.biography !== undefined && { biography: { value: '', public: '' } }), ...Object.fromEntries(WRITING.filter((key) => key in details).map((key) => [key, ''])) },
      }),
    },
    prototypeToken: { ...dataOf(actor.prototypeToken), name: actor.name, flags: {} },
    effects: listOf(actor.effects).map(openEffect),
    items: listOf(actor.items).map(openItem),
  };
}
