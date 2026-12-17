// Which categories are discretionary, as set by hand. Reports look only at
// these. Kept in the budget file as a synced preference, like budget views,
// so every phone that opens the budget uses the same choices. Categories
// you haven't set use the report's own guess.
import { useCallback, useMemo } from 'react';

import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

export const REPORT_CATEGORIES_PREF = 'budgetier.reportCategories';

export function parsePicks(raw: unknown): Map<string, boolean> {
  const out = new Map<string, boolean>();
  if (typeof raw !== 'string' || !raw) return out;
  try {
    const data = JSON.parse(raw) as { discretionary?: Record<string, unknown>; kinds?: Record<string, unknown> };
    for (const [id, on] of Object.entries(data?.discretionary ?? {})) if (id && typeof on === 'boolean') out.set(id, on);
    // Version 0.1.74 stored everyday, bill or left out.
    for (const [id, kind] of Object.entries(data?.kinds ?? {})) {
      if (id && !out.has(id) && (kind === 'everyday' || kind === 'bill' || kind === 'out')) out.set(id, kind === 'everyday');
    }
  } catch {
    // A broken preference counts as no choices.
  }
  return out;
}

export function formatPicks(picks: ReadonlyMap<string, boolean>): string {
  return JSON.stringify({ discretionary: Object.fromEntries([...picks].sort(([a], [b]) => a.localeCompare(b))) });
}

/** Your choices, and a way to set one category. */
export function useDiscretionaryPicks() {
  const [raw, setRaw] = useSyncedPref(REPORT_CATEGORIES_PREF as never) as unknown as [string | undefined, (v: string) => void];
  const picks = useMemo(() => parsePicks(raw), [raw]);
  const setPick = useCallback(
    (id: string, on: boolean) => {
      const next = new Map(picks);
      next.set(id, on);
      setRaw(formatPicks(next));
    },
    [picks, setRaw],
  );
  return [picks, setPick] as const;
}

/** Your choices first, then the guess. */
export function resolveDiscretionary(ids: readonly string[], picks: ReadonlyMap<string, boolean>, auto: ReadonlyMap<string, boolean>) {
  const out = new Set<string>();
  for (const id of ids) if (picks.get(id) ?? auto.get(id) ?? true) out.add(id);
  return out;
}
