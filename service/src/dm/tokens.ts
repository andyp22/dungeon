import type { TokenCounts } from './providers/types';

type Counts = Omit<TokenCounts, 'model'>;

const none = (): Counts => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

function addTo(total: Counts, used: Counts) {
  total.inputTokens += used.inputTokens;
  total.outputTokens += used.outputTokens;
  total.cacheReadTokens += used.cacheReadTokens;
  total.cacheWriteTokens += used.cacheWriteTokens;
}

const inWords = ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }: Counts) => {
  const n = (count: number) => count.toLocaleString('en-US');
  return `${n(inputTokens)} input, ${n(outputTokens)} output, ${n(cacheReadTokens)} cache read, ${n(cacheWriteTokens)} cache write`;
};

/** Tells the console what each run of a model used, and all runs together. Numbers only: the user is a player too. */
export function createTokenLog(log: (message: string) => void) {
  const total = none();

  function run(purpose: string) {
    const models = new Map<string, Counts>();
    let calls = 0;
    let over = false;

    function report() {
      if (!models.size) return;
      for (const [model, used] of models) {
        log(`Tokens for ${purpose} (${model}, ${calls} tool calls): ${inWords(used)}`);
        addTo(total, used);
      }
      models.clear();
      log(`Tokens since the start: ${inWords(total)}`);
    }

    return {
      call: () => {
        calls++;
      },
      add: ({ model, ...used }: TokenCounts) => {
        const sum = models.get(model) ?? none();
        addTo(sum, used);
        models.set(model, sum);
        if (over) report();
      },
      done: () => {
        over = true;
        report();
      },
    };
  }

  return { run };
}
