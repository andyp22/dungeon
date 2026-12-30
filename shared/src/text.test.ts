import { describe, expect, it } from 'vitest';
import { pagesOf } from './text';

describe('pagesOf', () => {
  it('cuts at the end of a line, or else of a word, and loses nothing', () => {
    expect(pagesOf('first line\nsecond line', 16)).toEqual(['first line\n', 'second line']);
    expect(pagesOf('one two three four', 10)).toEqual(['one two ', 'three four']);
  });

  it('cuts a word that is too long, but never a character in two', () => {
    expect(pagesOf('abcd\u{1F409}ef', 5)).toEqual(['abcd', '\u{1F409}ef']);
  });

  it('gives one empty page for no text', () => {
    expect(pagesOf('', 10)).toEqual(['']);
  });
});
