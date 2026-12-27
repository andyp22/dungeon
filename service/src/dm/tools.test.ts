import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameChanges, Step } from '../db/store';
import { MAX_CALLS, TOOLS, createToolExecutor } from './tools';

/** Keeps steps as the database does. */
function memorySteps() {
  const steps: Step[] = [];
  const notes: string[] = [];
  return {
    steps,
    notes,
    runStep: vi.fn(async (_turnId: string, step: Omit<Step, 'result'>, change: (changes: GameChanges) => Promise<unknown>) => {
      const done = steps.find(({ key }) => key === step.key);
      if (done) return done.result;
      const result = await change({ addNote: (text) => Promise.resolve(void notes.push(text)) });
      steps.push({ ...step, result });
      return result;
    }),
  };
}

let store: ReturnType<typeof memorySteps>;
let stop: AbortController;
const onFatal = vi.fn();
const executor = () => createToolExecutor({ turnId: 't', store, signal: stop.signal, onFatal });
beforeEach(() => {
  store = memorySteps();
  stop = new AbortController();
  onFatal.mockClear();
});
const note = (text: unknown) => ['add_gm_note', { text }] as const;

it('offers nothing but notes in this phase', () => {
  expect(TOOLS.map(({ name }) => name)).toEqual(['add_gm_note']);
});

describe('a tool call', () => {
  it('saves a note', async () => {
    expect(await executor().call(...note('The butler did it'))).toEqual({ content: '"saved; now write your reply in full"', isError: false });
    expect(store.notes).toEqual(['The butler did it']);
  });

  it('does the same thing once when the turn is tried again', async () => {
    const first = executor();
    await first.call(...note('a'));
    await first.call(...note('b'));
    const retry = executor();
    await retry.call(...note('b'));
    expect((await retry.call(...note('a'))).isError).toBe(false);
    expect(store.notes).toEqual(['a', 'b']);
    await retry.call(...note('c'));
    expect(store.notes).toEqual(['a', 'b', 'c']);
  });

  it('asked for twice in one attempt is done twice', async () => {
    const { call } = executor();
    await Promise.all([call(...note('a')), call(...note('a'))]);
    expect(store.notes).toEqual(['a', 'a']);
  });

  it.each([
    ['a missing argument', 'add_gm_note', {}, /text/],
    ['an unknown argument', 'add_gm_note', { text: 'a', visible: true }, /visible/],
    ['a wrong type', 'add_gm_note', { text: 1 }, /text/],
    ['no input', 'add_gm_note', undefined, /object/],
    ['too long a text', 'add_gm_note', { text: 'x'.repeat(10_000) }, /text/],
    ['an unknown tool', 'run_script', {}, /run_script/],
    ['a name every object has', 'constructor', {}, /constructor/],
  ])('with %s is refused and explained to the model', async (_case, name, input, expected) => {
    const { content, isError } = await executor().call(name, input);
    expect(isError).toBe(true);
    expect(content).toMatch(expected);
    expect(store.steps).toEqual([]);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it('is stored without what Postgres refuses', async () => {
    await executor().call(...note('a\0b\ud800'));
    expect(store.notes).toEqual(['ab\ufffd']);
    expect(store.steps[0]?.input).toEqual({ text: 'ab\ufffd' });
  });

  it('that cannot be stored ends the turn, and says nothing of why to the model', async () => {
    const error = new Error('db down');
    store.runStep.mockRejectedValueOnce(error);
    const { content, isError } = await executor().call(...note('a'));
    expect(isError).toBe(true);
    expect(content).not.toContain('db down');
    expect(onFatal).toHaveBeenCalledExactlyOnceWith(error);
  });

  it('changes nothing once the turn is called off', async () => {
    stop.abort();
    expect((await executor().call(...note('a'))).isError).toBe(true);
    expect(store.notes).toEqual([]);
  });

  it('beyond any honest number ends the turn', async () => {
    const { call } = executor();
    for (let i = 0; i < MAX_CALLS; i++) await call(...note(`${i}`));
    expect(onFatal).not.toHaveBeenCalled();
    expect((await call(...note('more'))).isError).toBe(true);
    expect(onFatal).toHaveBeenCalledOnce();
    expect(store.notes).toHaveLength(MAX_CALLS);
  });

  it('can be waited for', async () => {
    const running = executor();
    void running.call(...note('a'));
    await running.idle();
    expect(store.notes).toEqual(['a']);
  });
});
