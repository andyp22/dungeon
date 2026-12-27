/** Without a healthy heartbeat for this long, the DM signs in again. */
export const SILENCE_MS = 45_000;
const FIRST_RETRY_MS = 1_000;
export const MAX_RETRY_MS = 60_000;
const CHECK_MS = 1_000;

/** A browser signed in to Foundry as the DM. */
export interface Session {
  /** Resolves with the reason when the page is lost. */
  gone: Promise<string>;
  close: () => Promise<void>;
}

export interface KeeperOptions {
  /** Rejects with a message for the user when it cannot. Should give up when the signal aborts. */
  signIn: (signal: AbortSignal) => Promise<Session>;
  lastHealthyAt: () => number;
  log: (message: string) => void;
  signal: AbortSignal;
}

/** Waits, or returns early when told to stop. */
const sleep = (ms: number, signal: AbortSignal) =>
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

/**
 * Keeps the DM signed in until the signal aborts. The heartbeat decides: after a server crash the
 * browser can be on its own error page, with nothing left in it that could report a problem.
 */
export async function runKeeper({ signIn, lastHealthyAt, log, signal }: KeeperOptions): Promise<void> {
  /** Resolves with the reason to sign in again, or null when told to stop. */
  async function watch(session: Session): Promise<string | null> {
    const since = Date.now();
    let gone: string | null = null;
    void session.gone.then((reason) => (gone = reason));
    while (!signal.aborted) {
      if (gone !== null) return gone;
      if (Date.now() - Math.max(since, lastHealthyAt()) >= SILENCE_MS) {
        return lastHealthyAt() > since ? 'the heartbeat stopped' : 'the module did not connect';
      }
      await sleep(CHECK_MS, signal);
    }
    return null;
  }

  let retryMs = FIRST_RETRY_MS;
  let lastProblem = '';
  while (!signal.aborted) {
    let session: Session | null = null;
    try {
      session = await signIn(signal);
      const signedInAt = Date.now();
      if (!signal.aborted) log('The DM is signed in to Foundry');
      lastProblem = '';
      const reason = await watch(session);
      if (lastHealthyAt() > signedInAt) retryMs = FIRST_RETRY_MS;
      if (reason) log(`Signing in again: ${reason}`);
    } catch (error) {
      const problem = error instanceof Error ? error.message : String(error);
      if (problem !== lastProblem && !signal.aborted) log(`The DM cannot sign in, and keeps trying: ${problem}`);
      lastProblem = problem;
    }
    try {
      await session?.close();
    } catch {
      // It is gone already.
    }
    await sleep(retryMs, signal);
    retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
  }
}
