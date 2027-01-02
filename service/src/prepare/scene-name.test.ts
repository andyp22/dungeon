import { describe, expect, it } from 'vitest';
import { namesOf, readName } from './scene-name';

describe('the name of a scene', () => {
  it.each([
    ['Map 12 p71-79', { map: 12, finished: true, pages: { from: 71, to: 79 } }],
    ['Map 12 p71', { map: 12, finished: true, pages: { from: 71, to: 71 } }],
    ['Map 12 p3-5 f6', { map: 12, finished: true, pages: { from: 3, to: 5, file: 6 } }],
    ['Map 12 ready', { map: 12, finished: true }],
    ['Map 12', { map: 12, finished: false }],
    ['  map12   P 71 – 79  F 2 ', { map: 12, finished: true, pages: { from: 71, to: 79, file: 2 } }],
    ['MAP 12 READY', { map: 12, finished: true }],
    ['Map 12p7', { map: 12, finished: true, pages: { from: 7, to: 7 } }],
  ])('says which map it is and where the book tells of it: %s', (name, read) => {
    expect(readName(name)).toEqual(read);
  });

  it.each([
    ['Map 12 p79-71', 'backwards', 12], ['Map 12 pages 71', 'form', 12], ['Map 12 71-79', 'form', 12], ['Map 12 p', 'form', 12], ['Map 12 p0-3', 'form', 12], ['Map 12 p3 f0', 'form', 12],
    ['Map 12 f6', 'form', 12], ['Map 12 ready p7', 'form', 12], ['Map 12 (Copy)', 'form', 12], ['Map 12 p7-', 'form', 12], ['Map 12a', 'form', 12], ['Map 0 ready', 'form', undefined], ['Map #12 p7', 'form', undefined],
    ['Map 12 p12345678901', 'form', 12], ['Map 12-13 ready', 'form', 12], ['Map 12345678901', 'form', undefined],
  ])('that is tried and wrong is a problem: %s', (name, why, map) => {
    expect(readName(name)).toEqual({ problem: { kind: 'name', name, why }, ...(map && { map }) });
  });

  it.each(['Foundry Virtual Tabletop', '', 'Mapping 12', 'Map of the coast', 'Old map 12', 'Map'])('that is another scene is left alone: %s', (name) => {
    expect(readName(name)).toBeUndefined();
  });
});

describe('the scenes of a world', () => {
  it('are finished, not yet, wrong, or not of a map', () => {
    const [done, open, wrong, other] = ['Map 1 p2', 'Map 2', 'Map 3 page 2', 'Town'].map((name) => ({ name }));
    expect(namesOf([done!, open!, wrong!, other!])).toEqual({
      finished: [{ scene: done, map: 1, pages: { from: 2, to: 2 } }],
      open: [2],
      problems: [{ map: 3, finding: { kind: 'name', name: 'Map 3 page 2', why: 'form' } }],
    });
  });

  it('may not have two finished ones for one map, and an unfinished copy does no harm', () => {
    const scenes = ['Map 1 p2', 'map 1 ready', 'Map 1', 'Map 4 ready', 'Map 4'].map((name) => ({ name }));
    expect(namesOf(scenes)).toEqual({ finished: [{ scene: scenes[3], map: 4 }], open: [], problems: [{ map: 1, finding: { kind: 'two scenes' } }] });
  });
});
