// Which pictures of a book are surely one map, so that the user prepares it once, and which of them shows it best.
import { type MapRow, signs } from '../adventure/versions';

/** What two have in common if one answer of a model served both in an earlier version: that was only kept for what is surely the same map. */
function keyOf(row: MapRow, rows: ReadonlyMap<string, MapRow>): string {
  const seen = new Set<string>();
  let at = row.hash;
  for (let next = row.planOf; next !== null; next = rows.get(next)?.planOf ?? null) {
    if (seen.has(next)) return [...seen].sort()[0]!;
    seen.add(next);
    at = next;
  }
  return at;
}

/** All of `rows` that are surely the same map as this one, or as one that is, with itself and in their order. `isSame` looks at both pictures. */
export async function familyOf(row: MapRow, rows: readonly MapRow[], isSame: (one: MapRow, other: MapRow) => Promise<boolean>): Promise<MapRow[]> {
  const byHash = new Map(rows.map((each) => [each.hash, each]));
  const family = new Set([row]);
  // It grows while it is gone through.
  for (const one of family) {
    for (const other of rows) if (!family.has(other) && keyOf(one, byHash) === keyOf(other, byHash)) family.add(other);
  }
  for (const one of family) {
    for (const other of rows) {
      if (family.has(other) || !(await isSame(one, other))) continue;
      for (const kin of rows) if (kin === other || keyOf(kin, byHash) === keyOf(other, byHash)) family.add(kin);
    }
  }
  return rows.filter((each) => family.has(each));
}

/** What is within so much of the finest is as clear to the eye. */
const HARDLY_LESS = 0.9;

/** `finenessOf` is how many pixels a square has. Foundry draws a grid of its own, so one without is better. */
export function clearestOf(family: readonly MapRow[], finenessOf: (row: MapRow) => number): MapRow {
  const best = Math.max(...family.map(finenessOf));
  const [first] = family.filter((row) => finenessOf(row) >= HARDLY_LESS * best).sort((a, b) => Number(a.gridDrawn) - Number(b.gridDrawn) || signs(a) - signs(b) || finenessOf(b) - finenessOf(a));
  return first!;
}
