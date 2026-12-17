// Which categories feed the report, as picked by hand: everyday spending,
// bills or left out. Kept in the budget file as a synced preference, like
// budget views, so every phone that opens the budget uses the same picks.
// Categories with no pick use the report's own guess.
import { useCallback, useMemo } from 'react';

import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import type { ReportKind } from './monthReport';

export const REPORT_KINDS_PREF = 'budgetier.reportCategories';

const KINDS: ReportKind[] = ['everyday', 'bill', 'out'];

export function parseKinds(raw: unknown): Map<string, ReportKind> {
  const out = new Map<string, ReportKind>();
  if (typeof raw !== 'string' || !raw) return out;
  try {
    const data = JSON.parse(raw) as { kinds?: Record<string, unknown> };
    for (const [id, kind] of Object.entries(data?.kinds ?? {})) {
      if (id && KINDS.includes(kind as ReportKind)) out.set(id, kind as ReportKind);
    }
  } catch {
    // A broken preference counts as no picks.
  }
  return out;
}

export function formatKinds(kinds: ReadonlyMap<string, ReportKind>): string {
  return JSON.stringify({ kinds: Object.fromEntries([...kinds].sort(([a], [b]) => a.localeCompare(b))) });
}

/** The picks, and a way to pick (or with null, go back to the report's guess) for one category. */
export function useReportKinds() {
  const [raw, setRaw] = useSyncedPref(REPORT_KINDS_PREF as never) as unknown as [string | undefined, (v: string) => void];
  const kinds = useMemo(() => parseKinds(raw), [raw]);
  const setKind = useCallback(
    (id: string, kind: ReportKind | null) => {
      const next = new Map(kinds);
      if (kind) next.set(id, kind);
      else next.delete(id);
      setRaw(formatKinds(next));
    },
    [kinds, setRaw],
  );
  return [kinds, setKind] as const;
}

/** Picks first, then the guess. */
export function resolveKinds(ids: readonly string[], picked: ReadonlyMap<string, ReportKind>, auto: ReadonlyMap<string, ReportKind>) {
  const out = new Map<string, ReportKind>();
  for (const id of ids) {
    const kind = picked.get(id) ?? auto.get(id);
    if (kind) out.set(id, kind);
  }
  return out;
}
