// Which category a new charge most likely belongs in, from where its payee's
// money went before. Pure, so it can be tested on its own.

/** Fewest past charges a payee needs before one category counts as its usual. */
export const MIN_SEEN = 2;

/**
 * The usual category from a payee's recent categories (newest first): the one
 * used most, if it was used at least twice and more often than any other.
 * A tie or a single charge says too little, so the person picks.
 */
export function usualCategory(recent: Array<string | null | undefined>): string | null {
  const counts = new Map<string, number>();
  for (const c of recent) if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length || ranked[0][1] < MIN_SEEN) return null;
  if (ranked.length > 1 && ranked[1][1] === ranked[0][1]) return null;
  return ranked[0][0];
}

export type SortRow = { id: string; payee?: string | null; category?: string | null };
export type Suggestion = { category: string; why: 'picked' | 'usual' };

/**
 * A suggestion for each charge: what you just picked for the same payee in
 * this sitting comes first, then the payee's usual category.
 */
export function suggest(
  rows: SortRow[],
  picked: ReadonlyMap<string, string>,
  history: ReadonlyMap<string, Array<string | null>>,
): Map<string, Suggestion> {
  const out = new Map<string, Suggestion>();
  for (const row of rows) {
    if (!row.payee) continue;
    const mine = picked.get(row.payee);
    if (mine) {
      out.set(row.id, { category: mine, why: 'picked' });
      continue;
    }
    const usual = usualCategory(history.get(row.payee) ?? []);
    if (usual) out.set(row.id, { category: usual, why: 'usual' });
  }
  return out;
}
