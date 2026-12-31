import { describe, expect, it } from 'vitest';
import type { BookSection } from '../adventure/reading';
import { knownOf } from '../prepare/prepared';
import { type DrawnLabel, roomsOf } from '../prepare/rooms';
import { type DrawnWall, hideSecretDoors } from '../prepare/secret-doors';
import type { KnownOfMap } from './book-walls';
import { type DoorsNow, roomOf, roomsNow } from './book-rooms';

const NORMAL = { move: 20, sight: 20, door: 0, ds: 0 } as const;
type C = [number, number, number, number];
const wall = (...c: C): DrawnWall => ({ c, ...NORMAL });
const door = (ds: 0 | 2, ...c: C): DrawnWall => ({ c, ...NORMAL, door: 1, ds });
const secret = (ds: 0 | 2, ...c: C): DrawnWall => ({ ...door(ds, ...c), door: 2 });
const label = (text: string, col: number, row: number): DrawnLabel => ({ text, x: (col + 0.5) * 50, y: (row + 0.5) * 50 });
const FILE = 'ab'.repeat(32);

function known(walls: DrawnWall[], labels: DrawnLabel[], [columns, rows]: [number, number], book?: { from: number; to: number }): KnownOfMap {
  const size = { width: columns * 50, height: rows * 50, gridSize: 50 };
  const { map } = roomsOf({ ...size, walls, labels });
  const { secretDoors } = hideSecretDoors(walls, { gridSize: 50, columns, rows, normal: NORMAL });
  return knownOf({ file: 'f', also: [], scene: { ...size, walls: [], lights: [], lit: true }, known: { secretDoors, map, ...(book && { book: { file: FILE, ...book } }) } });
}

const [HIDDEN, LOCKED, BACK]: [C, C, C] = [[200, 50, 200, 100], [250, 150, 300, 150], [450, 150, 500, 150]];
/** Three rooms in a row over a corridor. The first two are joined by a locked secret door, the last two by an opening. */
const HOUSE = known([
  wall(0, 150, 50, 150), door(0, 50, 150, 100, 150), wall(100, 150, 250, 150), door(2, ...LOCKED), wall(300, 150, 450, 150), secret(0, ...BACK), wall(500, 150, 600, 150),
  wall(200, 0, 200, 50), secret(2, ...HIDDEN), wall(200, 100, 200, 150), wall(400, 0, 400, 50), wall(400, 100, 400, 150),
], [label('1', 1, 1), label('2', 6, 1), label('3', 10, 1), label('-', 1, 4)], [12, 6]);
/** As Foundry has the doors when nothing has happened yet. */
const NOW: DoorsNow = { doors: [[50, 150, 100, 150], LOCKED], lockedDoors: [{ at: { col: 5, row: 3 } }] };
const ways = (now?: DoorsNow, of = HOUSE) => Object.fromEntries(roomsNow(of, [], now).rooms.map(({ label: name, leadsTo = [] }) => [name, leadsTo.map(({ room, by }) => `${by} ${room}`)]));
const corridors = (now?: DoorsNow, of = HOUSE) => roomsNow(of, [], now).corridors;

describe('the rooms of a prepared map', () => {
  it('lead to those next to them and to corridors, of which it is told once where they lead', () => {
    expect(ways(NOW)).toEqual({ 1: ['secret 2', 'door corridor 1'], 2: ['secret 1', 'open 3', 'locked corridor 1'], 3: ['open 2', 'secret corridor 1'] });
    expect(corridors(NOW)).toEqual({ 'corridor 1': { door: ['1'], locked: ['2'], secret: ['3'] } });
    // Before the scene was read they are as they were drawn.
    expect(roomsNow(HOUSE, [])).toEqual(roomsNow(HOUSE, [], NOW));
  });

  it('are given with a square beside the way out, and without what only the service needs', () => {
    expect(roomsNow(HOUSE, [], NOW).rooms[0]).toEqual({
      label: '1', middle: { col: 1, row: 1 },
      leadsTo: [{ room: '2', by: 'secret', at: { col: 3, row: 1 } }, { room: 'corridor 1', by: 'door', at: { col: 1, row: 2 } }],
    });
  });

  it('lead on by a secret door as an ordinary one once it is found, and a locked one until it is unlocked', () => {
    const found = { doors: [...NOW.doors!, HIDDEN], lockedDoors: [...NOW.lockedDoors, { at: { col: 4, row: 1 } }] };
    expect([ways(found)[1], corridors(found)]).toEqual([['locked 2', 'door corridor 1'], corridors(NOW)]);
    expect([ways({ ...found, lockedDoors: [] })[1], corridors({ ...found, lockedDoors: [] })]).toEqual([['door 2', 'door corridor 1'], { 'corridor 1': { door: ['1', '2'], secret: ['3'] } }]);
    expect(corridors({ doors: [...NOW.doors!, BACK], lockedDoors: NOW.lockedDoors })).toEqual({ 'corridor 1': { door: ['1', '3'], locked: ['2'] } });
  });

  it('do not take one door for another that is near', () => {
    // From the room at the top left a locked door leads to the right, and an ordinary one beside it down.
    const corner = known([wall(100, 0, 100, 50), door(2, 100, 50, 100, 100), wall(100, 100, 100, 200), wall(0, 100, 50, 100), door(0, 50, 100, 100, 100), wall(100, 100, 200, 100)], [label('1', 0, 0), label('2', 3, 0), label('3', 0, 3)], [4, 4]);
    const doors: C[] = [[100, 50, 100, 100], [50, 100, 100, 100]];
    expect(ways({ doors, lockedDoors: [{ at: { col: 2, row: 1 } }] }, corner)[1]).toEqual(['locked 2', 'door 3']);
    expect(ways({ doors, lockedDoors: [] }, corner)[1]).toEqual(['door 2', 'door 3']);
    // The game master locked one that was not.
    expect(ways({ doors, lockedDoors: [{ at: { col: 1, row: 2 } }] }, corner)[1]).toEqual(['door 2', 'locked 3']);
  });

  it('lead to corridors that lead to others, and to no room where one leads nowhere else', () => {
    const wing = known([
      wall(0, 100, 50, 100), door(0, 50, 100, 100, 100), door(0, 150, 100, 200, 100), door(0, 200, 100, 250, 100), wall(100, 100, 150, 100), wall(250, 100, 400, 100),
      wall(100, 0, 100, 100), wall(200, 0, 200, 100), wall(300, 0, 300, 50), door(0, 300, 50, 300, 100), wall(250, 100, 250, 150), door(2, 250, 150, 250, 200),
    ], [label('1', 0, 0), label('2', 2, 0), label('3', 4, 0), label('-', 7, 0), label('-', 0, 3), label('-', 7, 3)], [8, 4]);
    expect(ways(undefined, wing)[1]).toEqual(['door corridor 1']);
    expect(ways(undefined, wing)[3]).toEqual(expect.arrayContaining(['door null', 'door corridor 1']));
    // Two doors of one room to it are one way.
    expect(corridors(undefined, wing)).toMatchObject({ 'corridor 1': { door: ['1', '2', '3'] } });
  });

  it('are one with all its ways where a label is in several places', () => {
    const cabins = known([wall(100, 0, 100, 50), door(0, 100, 50, 100, 100), wall(100, 100, 100, 200), wall(300, 0, 300, 50), door(2, 300, 50, 300, 100), wall(300, 100, 300, 200)], [label('2', 7, 1), label('3', 4, 1), label('2', 0, 1)], [8, 4]);
    const { rooms } = roomsNow(cabins, [], { doors: [[100, 50, 100, 100], [300, 50, 300, 100]], lockedDoors: [] });
    expect(rooms).toEqual([
      { label: '2', middle: { col: 0, row: 1 }, leadsTo: [{ room: '3', by: 'door', at: { col: 1, row: 1 } }, { room: '3', by: 'door', at: { col: 6, row: 1 } }] },
      { label: '3', middle: { col: 4, row: 1 }, leadsTo: [{ room: '2', by: 'door', at: { col: 1, row: 1 } }, { room: '2', by: 'door', at: { col: 6, row: 1 } }] },
    ]);
    expect([{ col: 0, row: 3 }, { col: 7, row: 3 }].map(roomOf(cabins))).toEqual(['2', '2']);
  });

  it('are where a creature stands, if it stands in one', () => {
    const room = roomOf(HOUSE);
    expect([{ col: 0, row: 0 }, { col: 11, row: 2 }, { col: 3, row: 4 }, { col: -1, row: 2 }].map(room)).toEqual(['1', '3', undefined, undefined]);
    expect(roomOf({ secretDoors: [], rooms: [{ label: '1', middle: { col: 0, row: 0 } }] })({ col: 0, row: 0 })).toBeUndefined();
  });

  it('of a map of an earlier version are as they were kept', () => {
    const rooms = [{ label: '1', middle: { col: 0, row: 0 } }];
    expect(roomsNow({ secretDoors: [], rooms }, [], NOW)).toEqual({ rooms });
  });
});

describe('where the book tells of them', () => {
  const section = (number: number, text: string): BookSection => ({ file: FILE, role: 'book', number, title: `Part ${number}`, above: [], also: [], page: number, lastPage: number, text });
  const two = (book?: { from: number; to: number }) => known([wall(100, 0, 100, 100)], [label('1', 0, 0), label('2', 3, 0), label('well', 0, 1)], [4, 2], book);
  const read = (sections: BookSection[], of = two({ from: 2, to: 4 })) => roomsNow(of, sections).rooms.map((room) => room.read);

  it('is found in the sections as they are now, and said if it is not the very place', () => {
    const text = '1. Porch\nBare.\n2. Hall\nBare too.';
    const nearest = { section: `${FILE.slice(0, 12)}:2`, exact: false };
    expect(read([section(1, 'Before.'), section(2, text)])).toEqual([{ section: `${FILE.slice(0, 12)}:2` }, { section: `${FILE.slice(0, 12)}:2` }, nearest]);
    // A new import cut it in another way, and the page is only said where it is not the first.
    const long = `1. Porch\n${'Bare. '.repeat(3_000)}\n2. Hall\nBare too.`;
    expect(read([section(2, 'Before.'), section(3, long)])[1]).toEqual({ section: `${FILE.slice(0, 12)}:3`, page: expect.any(Number) as number });
  });

  it('is left out without pages, and if the file is not there any more', () => {
    expect(read([section(2, '1. Porch')], two())).toEqual([undefined, undefined, undefined]);
    expect(read([])).toEqual([undefined, undefined, undefined]);
  });
});
