import { describe, expect, it } from 'vitest';
import { asksOf } from './asks';

describe('what is asked for', () => {
  it('is an adventure, and all of its maps or some', () => {
    expect(asksOf(['Some Tale'], 'maps:collect')).toEqual({ adventure: 'Some Tale' });
    expect(asksOf(['Some Tale', '--maps=12, 22,12'], 'maps:collect')).toEqual({ adventure: 'Some Tale', numbers: [12, 22] });
    expect(asksOf(['--maps=1', 'Some Tale', 'reference/x y'], 'maps:prepare')).toEqual({ adventure: 'Some Tale', numbers: [1], folder: 'reference/x y' });
  });

  it.each([[[]], [['']], [['--maps=1']], [['A', '--maps=']], [['A', '--maps=0']], [['A', '--maps=x']], [['A', '--maps=1', '--maps=2']], [['A', '--remove']], [['A', 'b', 'c']]])('is refused with how to use it: %j', (argv) => {
    expect(() => asksOf(argv, 'maps:prepare')).toThrow(/npm run maps:prepare -- "<adventure name>" \[--maps=12,22\] \[folder of the adventure\]/);
  });

  it('has no folder where none is read', () => {
    expect(() => asksOf(['A', 'reference/x'], 'maps:collect')).toThrow(/npm run maps:collect -- "<adventure name>" \[--maps=12,22\]$/);
  });
});
