// The name of a scene says which map it is and, once that is finished, where the book tells of it.
import type { Finding, Problem } from './findings';

/** Pages as the PDF viewer counts them, of the book if no file is given. */
export interface Pages {
  from: number;
  to: number;
  /** As the command numbers the files. */
  file?: number;
}

export type Name = { map: number; finished: boolean; pages?: Pages } | { map?: number; problem: Problem };

const NUMBER = String.raw`([1-9]\d{0,5})`;
const TRIED = /^map\s*#?\s*\d/i;
const MAP = new RegExp(String.raw`^map\s*${NUMBER}(?!\d)(.*)$`, 'i');
const PAGES = new RegExp(String.raw`^p\s*${NUMBER}(?:\s*[-–—]\s*${NUMBER})?(?:\s*f\s*${NUMBER})?$`, 'i');

/** Nothing for a scene that has nothing to do with a map to prepare. */
export function readName(name: string): Name | undefined {
  const given = name.trim();
  if (!TRIED.test(given)) return undefined;
  const [, number, more = ''] = MAP.exec(given) ?? [];
  const rest = more.trim();
  const of = number === undefined ? {} : { map: Number(number) };
  const wrong = (why: 'form' | 'backwards'): Name => ({ ...of, problem: { kind: 'name', name, why } });
  if (of.map === undefined) return wrong('form');
  if (!rest) return { map: of.map, finished: false };
  if (/^ready$/i.test(rest)) return { map: of.map, finished: true };
  const [found, first, last = first, file] = PAGES.exec(rest) ?? [];
  if (!found) return wrong('form');
  const pages = { from: Number(first), to: Number(last), ...(file && { file: Number(file) }) };
  return pages.from > pages.to ? wrong('backwards') : { map: of.map, finished: true, pages };
}

export function namesOf<Scene extends { name: string }>(scenes: readonly Scene[]) {
  const finished: { scene: Scene; map: number; pages?: Pages }[] = [];
  const open = new Set<number>();
  const problems: { map?: number; finding: Finding }[] = [];
  for (const scene of scenes) {
    const read = readName(scene.name);
    if (!read) continue;
    if ('problem' in read) problems.push({ ...(read.map !== undefined && { map: read.map }), finding: read.problem });
    else if (read.finished) finished.push({ scene, map: read.map, ...(read.pages && { pages: read.pages }) });
    else open.add(read.map);
  }
  const twice = new Set(finished.filter(({ map }, i) => finished.findIndex((other) => other.map === map) !== i).map(({ map }) => map));
  return {
    finished: finished.filter(({ map }) => !twice.has(map)),
    /** The maps that have a scene, and none that is finished. */
    open: [...open].filter((map) => !finished.some((done) => done.map === map)),
    problems: [...problems, ...[...twice].map((map) => ({ map, finding: { kind: 'two scenes' } as const }))],
  };
}
