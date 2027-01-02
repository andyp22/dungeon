export interface Asked {
  adventure: string;
  /** The numbers of maps. All if there are none. */
  numbers?: number[];
  /** Where the pictures of the adventure are. */
  folder?: string;
}

export function asksOf(argv: readonly string[], command: 'maps:prepare' | 'maps:collect'): Asked {
  const takesFolder = command === 'maps:prepare';
  const usage = new Error(`How to use it: npm run ${command} -- "<adventure name>" [--maps=12,22]${takesFolder ? ' [folder of the adventure]' : ''}`);
  const options = argv.filter((arg) => arg.startsWith('--'));
  const [adventure, folder, ...rest] = argv.filter((arg) => !arg.startsWith('--')).map((arg) => arg.trim());
  if (!adventure || rest.length || (folder !== undefined && (!folder || !takesFolder)) || options.length > 1 || options.some((option) => !option.startsWith('--maps='))) throw usage;
  const numbers = options[0]?.slice('--maps='.length).split(',').map((number) => number.trim());
  if (numbers && !numbers.every((number) => /^[1-9]\d{0,8}$/.test(number))) throw usage;
  return { adventure, ...(numbers && { numbers: [...new Set(numbers.map(Number))] }), ...(folder && { folder }) };
}
