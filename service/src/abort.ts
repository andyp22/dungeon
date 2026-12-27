/** What `work` gives, or the signal's reason as soon as it aborts, whether or not `work` ever ends. */
export function untilAborted<Result>(work: Promise<Result>, signal: AbortSignal): Promise<Result> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason as Error);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Waits, or returns early when told to stop. */
export const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
    if (signal.aborted) done();
  });

export interface Backoff {
  /** The first wait before something that failed is tried again. It doubles each time. */
  retryMs: number;
  maxRetryMs: number;
}

/** The growing waits between tries. Each call waits once, and rejects when told to stop. */
export function backoff({ retryMs, maxRetryMs }: Backoff, signal: AbortSignal) {
  let wait = retryMs;
  return async () => {
    await sleep(wait, signal);
    signal.throwIfAborted();
    wait = Math.min(wait * 2, maxRetryMs);
  };
}

/** Why a clock aborts. */
export class TimeUp extends Error {}

/** Aborts `signal` once `ms` have passed on it. It stands still while something is held. */
export function createClock(ms: number) {
  const controller = new AbortController();
  let left = ms;
  let holding = 0;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = () => {
    since = Date.now();
    timer = setTimeout(() => controller.abort(new TimeUp()), left);
  };
  const stop = () => clearTimeout(timer);
  go();
  return {
    signal: controller.signal,
    stop,
    /** Does something whose time does not count. */
    hold: async <Result>(work: () => Promise<Result>): Promise<Result> => {
      if (holding++ === 0) {
        stop();
        left = Math.max(0, left - (Date.now() - since));
      }
      try {
        return await work();
      } finally {
        if (--holding === 0) go();
      }
    },
  };
}
