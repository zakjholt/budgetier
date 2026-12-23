// Searching payees: names that start with what you typed come first, then
// names with a word that does, then any that contain it. Pure, for tests.

type Named = { id: string; name: string };

/** Payees Actual makes for itself, hidden unless you search for them. */
export const INTERNAL_PAYEES = ['Starting Balance'];

export function matchPayees<P extends Named>(payees: P[], search: string, recent: string[] = []) {
  const everyday = payees.filter(p => !INTERNAL_PAYEES.includes(p.name)).sort((a, b) => a.name.localeCompare(b.name));
  const needle = search.trim().toLowerCase();
  if (!needle) return { matches: [] as P[], exact: false, everyday };
  const rank = (p: P) => {
    const name = p.name.toLowerCase();
    if (name.startsWith(needle)) return 0;
    if (name.split(/[\s\-/&.]+/).some(w => w.startsWith(needle))) return 1;
    return name.includes(needle) ? 2 : -1;
  };
  const used = (p: P) => {
    const i = recent.indexOf(p.id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const matches = payees
    .map(p => ({ p, r: rank(p) }))
    .filter(x => x.r >= 0)
    .sort((a, b) => a.r - b.r || used(a.p) - used(b.p) || a.p.name.localeCompare(b.p.name))
    .map(x => x.p);
  const exact = payees.some(p => p.name.trim().toLowerCase() === needle);
  return { matches, exact, everyday };
}
