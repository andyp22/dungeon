import { describe, expect, it } from 'vitest';
import { type Finding, checkScene, isProblem, wordsOf } from './findings';

const scene = {
  picture: { file: 'a.webp', x: 0, y: 0, width: 2_000, height: 1_000 },
  grid: { square: true, size: 100, feet: 5 },
  walls: 10,
  lights: 2,
  others: { tokens: 0, drawings: 0 },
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
    expect(checkScene({ ...scene, walls: 20_001, lights: 501, others: { ...scene.others, tokens: 1, drawings: 3 } }, wanted)).toEqual([
      { kind: 'too many', what: 'walls', count: 20_001, most: 20_000 },
      { kind: 'too many', what: 'lights', count: 501, most: 500 },
      { kind: 'left out', what: { tokens: 1, drawings: 3 } },
    ]);
  });
});

describe('what is wrong with a map', () => {
  it.each<[Finding, boolean, string]>([
    [{ kind: 'name', name: 'Map 12 pages 71', why: 'form' }, true, 'Map 12: the name "Map 12 pages 71" is not understood. Write it as "Map 12 p71-79", "Map 12 p3-5 f6" or "Map 12 ready".'],
    [{ kind: 'name', name: 'Map 12 p79-71', why: 'backwards' }, true, 'Map 12: in the name "Map 12 p79-71" the last page comes before the first.'],
    [{ kind: 'two scenes' }, true, 'Map 12: two scenes with this number are finished. Take the pages or "ready" out of the name of one.'],
    [{ kind: 'twice', label: 'start' }, true, 'Map 12: the label start is used twice.'],
    [{ kind: 'places', label: '2', count: 3 }, false, 'Map 12: the room 2 is in 3 places. That is right if the book has it so. If not, one of the labels is wrong.'],
    [{ kind: 'misplaced', label: '4' }, true, 'Map 12: the label 4 is on a wall or outside of the map. Move it into its room.'],
    [{ kind: 'no page', page: 400 }, true, 'Map 12: there is no page 400 in that file.'],
    [{ kind: 'no file', file: 9 }, true, 'Map 12: there is no file 9.'],
    [{ kind: 'picture' }, true, 'Map 12: the picture was moved, resized or replaced.'],
    [{ kind: 'squares' }, true, 'Map 12: the squares were changed. They must be square, 5 feet, and as large as they were.'],
    [{ kind: 'too many', what: 'walls', count: 20_001, most: 20_000 }, true, 'Map 12: there are 20001 walls. The most is 20000.'],
    [{ kind: 'not labelled', numbers: ['2C', '2E'] }, false, 'Map 12: the pages have the numbers 2C and 2E, and no room here has them as its label. That is right if they are on another map.'],
    [{ kind: 'not labelled', numbers: ['5'] }, false, 'Map 12: the pages have the number 5, and no room here has it as its label. That is right if it is on another map.'],
    [{ kind: 'not in book', labels: ['5'] }, false, 'Map 12: the label 5 is not in the pages of the book.'],
    [{ kind: 'one space', labels: ['1', '2', '3'] }, false, 'Map 12: the labels 1, 2 and 3 are in one open space. Each square goes to the nearest.'],
    [{ kind: 'no label', beside: ['1', '2'], at: { col: 3, row: 4 } }, false, 'Map 12: a closed-off space beside the rooms 1 and 2 has no label.'],
    [{ kind: 'no label', beside: ['1'], at: { col: 3, row: 4 } }, false, 'Map 12: a closed-off space beside the room 1 has no label.'],
    [{ kind: 'no label', beside: [], at: { col: 3, row: 4 } }, false, 'Map 12: a closed-off space has no label.'],
    [{ kind: 'left out', what: { tokens: 1, drawings: 3 } }, false, 'Map 12: these are not taken: 1 token, 3 drawings without text.'],
    [{ kind: 'not taken', what: 'sound', why: 'missing', count: 2 }, false, 'Map 12: 2 sounds are not taken, as their files are gone.'],
    [{ kind: 'not taken', what: 'tile', why: 'missing', count: 1 }, false, 'Map 12: 1 tile is not taken, as its file is gone.'],
    [{ kind: 'not taken', what: 'tile', why: 'hidden', count: 3 }, false, 'Map 12: 3 tiles are not taken, as they are hidden.'],
    [{ kind: 'not taken', what: 'sound', why: 'off', count: 1 }, false, 'Map 12: 1 sound is not taken, as it is switched off, or has no radius.'],
    [{ kind: 'not taken', what: 'tile', why: 'too large', count: 1 }, false, 'Map 12: 1 tile is not taken, as its file is too large. The most is 20 MB, and 100 MB for a video.'],
    [{ kind: 'not taken', what: 'sound', why: 'too large', count: 2 }, false, 'Map 12: 2 sounds are not taken, as their files are too large. The most is 30 MB.'],
    [{ kind: 'not taken', what: 'sound', why: 'too many', count: 4 }, false, 'Map 12: 4 sounds are not taken, as a map can have no more than 200.'],
    [{ kind: 'not copied' }, true, 'Map 12: the files of its tiles and sounds could not be copied to data/prepared-maps/files. Is the disk full?'],
    [{ kind: 'places left out', regions: { nameless: 2, outside: 1, odd: 0 }, notes: { nameless: 1, outside: 0, odd: 1 } }, false, 'Map 12: these are not taken: 2 regions without a name, 1 region outside of the picture, 1 note without a text, 1 note that is not known here.'],
    [{ kind: 'places left out', regions: { nameless: 0, outside: 0, odd: 2 }, notes: { nameless: 2, outside: 0, odd: 0 } }, false, 'Map 12: these are not taken: 2 regions that are not known here, 2 notes without a text.'],
    [{ kind: 'begins', region: 'Main entrance' }, false, 'Map 12: the party arrives at the region "Main entrance".'],
    [{ kind: 'begins', region: 'Gate', put: 'beside' }, false, 'Map 12: the party arrives behind the door beside the region "Gate", as that lies outside of the rooms. If that is wrong, write the label start where it arrives.'],
    [{ kind: 'begins', region: 'Gate', put: 'nowhere' }, false, 'Map 12: the party cannot arrive at the region "Gate": it lies outside of the rooms, and no door is beside it. Write the label start where it arrives.'],
    [{ kind: 'several ways', names: ['2A Stairs to 2C and 2D'] }, false, 'Map 12: "2A Stairs to 2C and 2D" names more than one room to which it leads, and only one is understood. Draw a region for each.'],
    [{ kind: 'too much marked', places: 3, texts: 0 }, false, 'Map 12: too much is marked on it. Left out: 3 regions or notes.'],
    [{ kind: 'too much marked', places: 1, texts: 1 }, false, 'Map 12: too much is marked on it. Left out: 1 region or note, the text of 1 note.'],
    [{ kind: 'begins' }, false, 'Map 12: several regions could be where the party arrives, so none was taken. Write the label start there.'],
    [{ kind: 'other scene' }, true, 'Map 12: this scene was not made by npm run maps:prepare. Draw on the one that was.'],
    [{ kind: 'other scene', made: 22 }, true, 'Map 12: this scene was made for map 22. Put that number into its name.'],
    [{ kind: 'no copy' }, true, 'Map 12: its picture for players is gone, or was made anew in another size. Run npm run adventure:maps on the whole folder. If that does not help, see the README under "A picture that was made anew".'],
    [{ kind: 'odd' }, true, 'Map 12: something in this scene is not known here, perhaps from another version of Foundry or from a module.'],
    [{ kind: 'lights', hidden: 2, outside: 0 }, false, 'Map 12: these lights are not taken: 2 that are hidden.'],
    [{ kind: 'lights', hidden: 1, outside: 1 }, false, 'Map 12: these lights are not taken: 1 that is hidden, 1 outside of the picture.'],
    [{ kind: 'loose door', at: { col: 3, row: 4 } }, false, 'Map 12: the secret door in the square 4 from the left and 5 from the top does not touch the wall beside it, or is not in one line with it. Draw its ends on those of the wall.'],
    [{ kind: 'shut door', at: { col: 0, row: 4 } }, true, 'Map 12: the secret door in the square 1 from the left and 5 from the top would stay shut when it is found, as another wall runs just behind it or over it. Take that part of the wall away, or put the door into it.'],
    [{ kind: 'changed' }, true, 'Map 12: npm run adventure:maps changed its picture meanwhile. Run npm run maps:collect again.'],
    [{ kind: 'dark' }, false, 'Map 12: there are no lights and Global Illumination is off. Without a light of their own or darkvision nobody will see anything.'],
  ])('is told in words: %j', (finding, problem, words) => {
    expect(isProblem(finding)).toBe(problem);
    expect(wordsOf(12, finding)).toBe(words);
  });

  it('is told without the number where that is not known', () => {
    expect(wordsOf(undefined, { kind: 'name', name: 'Map #1', why: 'form' })).toMatch(/^A scene: the name "Map #1" is/);
  });
});
