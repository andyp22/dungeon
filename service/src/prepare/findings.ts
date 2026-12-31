// What the check of a prepared map says. The user is also the player: maps are called by their number and rooms by their label, and no word of the book is said.
import { MAP_LIMITS, type Square } from '@dungeon/shared';

/** A map with one of these is not taken until it is put right. */
export type Problem =
  | { kind: 'name'; name: string; why: 'form' | 'backwards' }
  | { kind: 'two scenes' }
  /** Only the place to begin can be there once and no more. */
  | { kind: 'twice'; label: string }
  | { kind: 'misplaced'; label: string }
  | { kind: 'no page'; page: number }
  | { kind: 'no file'; file: number }
  | { kind: 'picture' }
  | { kind: 'squares' }
  /** `made` is the map that it was made for. Not there if no command made it. */
  | { kind: 'other scene'; made?: number }
  /** Of the copy for players that it shows. */
  | { kind: 'no copy' }
  | { kind: 'odd' }
  /** A secret door that could not be gone through once it is found, by its square. */
  | { kind: 'shut door'; at: Square }
  /** The picture is another than when the command began. */
  | { kind: 'changed' }
  | { kind: 'too many'; what: 'walls' | 'lights'; count: number; most: number };

/** With these it is taken all the same. */
export type Remark =
  | { kind: 'not labelled'; numbers: string[] }
  | { kind: 'not in book'; labels: string[] }
  /** The label is in so many places that are not joined, which are one room. */
  | { kind: 'places'; label: string; count: number }
  | { kind: 'one space'; labels: string[] }
  /** `at` is a square of it. */
  | { kind: 'no label'; beside: string[]; at: Square }
  /** A secret door that does not lie well in its wall. */
  | { kind: 'loose door'; at: Square }
  | { kind: 'left out'; what: Partial<Others> }
  /** Those that are not taken. */
  | { kind: 'lights'; hidden: number; outside: number }
  | { kind: 'dark' };

export type Finding = Problem | Remark;

/** How many there are of what is not taken from a scene. The hidden layer with the original is not counted among the tiles. */
export type Others = Record<'tokens' | 'sounds' | 'notes' | 'regions' | 'tiles', number>;

const REMARKS: ReadonlySet<Finding['kind']> = new Set<Remark['kind']>(['not labelled', 'not in book', 'places', 'one space', 'no label', 'loose door', 'left out', 'lights', 'dark']);
export const isProblem = (finding: Finding): finding is Problem => !REMARKS.has(finding.kind);

const list = (words: readonly string[]) => (words.length < 2 ? words.join() : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const some = (word: string, words: readonly string[]) => `the ${word}${words.length === 1 ? '' : 's'} ${list(words)}`;

/** As the user counts squares. */
const inSquare = ({ col, row }: Square) => `in the square ${col + 1} from the left and ${row + 1} from the top`;

function said(finding: Finding): string {
  switch (finding.kind) {
    case 'name':
      return finding.why === 'backwards'
        ? `in the name "${finding.name}" the last page comes before the first.`
        : `the name "${finding.name}" is not understood. Write it as "Map 12 p71-79", "Map 12 p3-5 f6" or "Map 12 ready".`;
    case 'two scenes': return 'two scenes with this number are finished. Take the pages or "ready" out of the name of one.';
    case 'twice': return `the label ${finding.label} is used twice.`;
    case 'misplaced': return `the label ${finding.label} is on a wall or outside of the map. Move it into its room.`;
    case 'no page': return `there is no page ${finding.page} in that file.`;
    case 'no file': return `there is no file ${finding.file}.`;
    case 'picture': return 'the picture was moved, resized or replaced.';
    case 'squares': return 'the squares were changed. They must be square, 5 feet, and as large as they were.';
    case 'other scene': return finding.made === undefined ? 'this scene was not made by npm run maps:prepare. Draw on the one that was.' : `this scene was made for map ${finding.made}. Put that number into its name.`;
    case 'no copy': return 'its picture for players is gone, or was made anew in another size. Run npm run adventure:maps on the whole folder. If that does not help, see the README under "A picture that was made anew".';
    case 'odd': return 'something in this scene is not known here, perhaps from another version of Foundry or from a module.';
    case 'loose door': return `the secret door ${inSquare(finding.at)} does not touch the wall beside it, or is not in one line with it. Draw its ends on those of the wall.`;
    case 'shut door': return `the secret door ${inSquare(finding.at)} would stay shut when it is found, as another wall runs just behind it or over it. Take that part of the wall away, or put the door into it.`;
    case 'changed': return 'npm run adventure:maps changed its picture meanwhile. Run npm run maps:collect again.';
    case 'lights': return `these lights are not taken: ${[...(finding.hidden ? [`${finding.hidden} that ${finding.hidden === 1 ? 'is' : 'are'} hidden`] : []), ...(finding.outside ? [`${finding.outside} outside of the picture`] : [])].join(', ')}.`;
    case 'dark': return 'there are no lights and Global Illumination is off. Without a light of their own or darkvision nobody will see anything.';
    case 'too many': return `there are ${finding.count} ${finding.what}. The most is ${finding.most}.`;
    case 'not labelled': return `the pages have ${some('number', finding.numbers)}, and no room has ${finding.numbers.length === 1 ? 'it' : 'them'} as its label.`;
    case 'not in book': return `${some('label', finding.labels)} ${finding.labels.length === 1 ? 'is' : 'are'} not in the pages of the book.`;
    case 'places': return `the room ${finding.label} is in ${finding.count} places. That is right if the book has it so. If not, one of the labels is wrong.`;
    case 'one space': return `${some('label', finding.labels)} are in one open space. Each square goes to the nearest.`;
    case 'no label': return `a closed-off space ${finding.beside.length ? `beside ${some('room', finding.beside)} ` : ''}has no label.`;
    case 'left out': return `these are not taken: ${Object.entries(finding.what).map(([what, count]) => `${count} ${count === 1 ? what.slice(0, -1) : what}`).join(', ')}.`;
  }
}

/** In words for the user, by the number of the map. */
export const wordsOf = (map: number | undefined, finding: Finding): string => `${map === undefined ? 'A scene' : `Map ${map}`}: ${said(finding)}`;

export interface FoundScene {
  /** Where it lies in the scene, in pixels, from the corner that it was made in. */
  picture: { file: string; x: number; y: number; width: number; height: number } | undefined;
  grid: { square: boolean; size: number; /** A square's side. Something else than 5 if the unit is not feet. */ feet: number };
  walls: number;
  lights: number;
  others: Others;
}

/** What a scene has that it was not made with. */
export function checkScene({ picture, grid, walls, lights, others }: FoundScene, made: { file: string; width: number; height: number; gridSize: number }): Finding[] {
  const isSame = picture?.file === made.file && picture.x === 0 && picture.y === 0 && picture.width === made.width && picture.height === made.height;
  const left = Object.entries(others).filter(([, count]) => count > 0);
  return [
    ...(isSame ? [] : [{ kind: 'picture' } as const]),
    ...(grid.square && grid.feet === 5 && grid.size === made.gridSize ? [] : [{ kind: 'squares' } as const]),
    ...([['walls', walls], ['lights', lights]] as const).flatMap(([what, count]) => (count > MAP_LIMITS[what] ? [{ kind: 'too many', what, count, most: MAP_LIMITS[what] } as const] : [])),
    ...(left.length ? [{ kind: 'left out', what: Object.fromEntries(left) } as const] : []),
  ];
}
