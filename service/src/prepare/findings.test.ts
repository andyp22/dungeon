import { describe, expect, it } from 'vitest';
import { type Finding, checkScene, isProblem, wordsOf } from './findings';

const scene = {
  picture: { file: 'a.webp', x: 0, y: 0, width: 2_000, height: 1_000 },
  grid: { square: true, size: 100, feet: 5 },
  walls: 10,
  lights: 2,
  others: { tokens: 0, sounds: 0, notes: 0, regions: 0, tiles: 0 },
};
const wanted = { file: 'a.webp', width: 2_000, height: 1_000, gridSize: 100 };

describe('the check of a scene', () => {
  it('finds nothing in one that was left as it was made', () => {
    expect(checkScene(scene, wanted)).toEqual([]);
  });

  it.each([
    [{ picture: { ...scene.picture, file: 'b.webp' } }], [{ picture: { ...scene.picture, x: 100 } }], [{ picture: { ...scene.picture, height: 900 } }], [{ picture: undefined }],
  ])('sees that the picture is another, or elsewhere: %j', (change) => {
    expect(checkScene({ ...scene, ...change }, wanted)).toEqual([{ kind: 'picture' }]);
  });

  it.each([[{ square: false }], [{ feet: 10 }], [{ size: 50 }]])('sees that the squares are others: %j', (change) => {
    expect(checkScene({ ...scene, grid: { ...scene.grid, ...change } }, wanted)).toEqual([{ kind: 'squares' }]);
  });

  it('sees too many walls and lights, and what is not taken', () => {
    expect(checkScene({ ...scene, walls: 20_001, lights: 501, others: { ...scene.others, tokens: 1, notes: 3 } }, wanted)).toEqual([
      { kind: 'too many', what: 'walls', count: 20_001, most: 20_000 },
      { kind: 'too many', what: 'lights', count: 501, most: 500 },
      { kind: 'left out', what: { tokens: 1, notes: 3 } },
    ]);
  });
});

describe('what is wrong with a map', () => {
  it.each<[Finding, boolean, string]>([
    [{ kind: 'name', name: 'Map 12 pages 71', why: 'form' }, true, 'Map 12: the name "Map 12 pages 71" is not understood. Write it as "Map 12 p71-79", "Map 12 p3-5 f6" or "Map 12 ready".'],
    [{ kind: 'name', name: 'Map 12 p79-71', why: 'backwards' }, true, 'Map 12: in the name "Map 12 p79-71" the last page comes before the first.'],
    [{ kind: 'two scenes' }, true, 'Map 12: two scenes with this number are finished. Take the pages or "ready" out of the name of one.'],
    [{ kind: 'twice', label: '4' }, true, 'Map 12: the label 4 is used twice.'],
    [{ kind: 'misplaced', label: '4' }, true, 'Map 12: the label 4 is on a wall or outside of the map. Move it into its room.'],
    [{ kind: 'no page', page: 400 }, true, 'Map 12: there is no page 400 in that file.'],
    [{ kind: 'no file', file: 9 }, true, 'Map 12: there is no file 9.'],
    [{ kind: 'picture' }, true, 'Map 12: the picture was moved, resized or replaced.'],
    [{ kind: 'squares' }, true, 'Map 12: the squares were changed. They must be square, 5 feet, and as large as they were.'],
    [{ kind: 'too many', what: 'walls', count: 20_001, most: 20_000 }, true, 'Map 12: there are 20001 walls. The most is 20000.'],
    [{ kind: 'not labelled', numbers: ['5', '7'] }, false, 'Map 12: the pages have the numbers 5 and 7, and no room has them as its label.'],
    [{ kind: 'not in book', labels: ['5'] }, false, 'Map 12: the label 5 is not in the pages of the book.'],
    [{ kind: 'one space', labels: ['1', '2', '3'] }, false, 'Map 12: the labels 1, 2 and 3 are in one open space. Each square goes to the nearest.'],
    [{ kind: 'no label', beside: ['1', '2'], at: { col: 3, row: 4 } }, false, 'Map 12: a closed-off space beside the rooms 1 and 2 has no label.'],
    [{ kind: 'no label', beside: ['1'], at: { col: 3, row: 4 } }, false, 'Map 12: a closed-off space beside the room 1 has no label.'],
    [{ kind: 'no label', beside: [], at: { col: 3, row: 4 } }, false, 'Map 12: a closed-off space has no label.'],
    [{ kind: 'left out', what: { tokens: 1, notes: 3 } }, false, 'Map 12: these are not taken: 1 token, 3 notes.'],
  ])('is told in words: %j', (finding, problem, words) => {
    expect(isProblem(finding)).toBe(problem);
    expect(wordsOf(12, finding)).toBe(words);
  });

  it('is told without the number where that is not known', () => {
    expect(wordsOf(undefined, { kind: 'name', name: 'Map #1', why: 'form' })).toMatch(/^A scene: the name "Map #1" is/);
  });
});
