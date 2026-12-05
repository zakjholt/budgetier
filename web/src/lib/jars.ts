import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, type CategoryGroup, type Month } from './api';

export const FILLS = ['var(--fill-sage)', 'var(--fill-blue)', 'var(--fill-honey)', 'var(--fill-clay)'];

export type JarInfo = {
  id: string;
  name: string;
  group: string;
  /** null when the month has no budget figures (e.g. income categories). */
  balance: number | null;
  fillPct: number;
  color: string;
};

/** How full a jar is: what's left out of what was in it this month (spent is negative in Actual). */
export function fillPercent(balance: number, spent: number): number {
  if (balance <= 0) return 0;
  const available = balance - spent;
  return available > 0 ? Math.min(100, Math.round((balance / available) * 100)) : 100;
}

export function useMonth(month: string) {
  return useQuery({ queryKey: ['month', month], queryFn: () => api.get<Month>(`/api/months/${month}`), retry: false });
}

export function useCategoryGroups() {
  return useQuery({ queryKey: ['categories'], queryFn: () => api.get<CategoryGroup[]>('/api/categories'), staleTime: 300_000 });
}

/**
 * Every jar a purchase can go in, with this month's figures where Actual has them.
 * Colors follow the same order as the Jars screen so a jar looks the same everywhere.
 */
export function useJars(month: string, { income = false } = {}) {
  const monthQ = useMonth(month);
  const groupsQ = useCategoryGroups();
  const jars = useMemo<JarInfo[]>(() => {
    const figures = new Map<string, { balance: number; spent: number; color: string }>();
    monthQ.data?.groups.forEach((g, gi) =>
      g.categories.forEach((c, ci) => figures.set(c.id, { balance: c.balance, spent: c.spent, color: FILLS[(gi + ci) % FILLS.length] })),
    );
    return (groupsQ.data ?? [])
      .filter((g) => (income ? true : !g.isIncome))
      .flatMap((g) =>
        g.categories.map((c, ci) => {
          const f = figures.get(c.id);
          return {
            id: c.id,
            name: c.name,
            group: g.name,
            balance: f && !g.isIncome ? f.balance : null,
            fillPct: f ? fillPercent(f.balance, f.spent) : 0,
            color: f?.color ?? FILLS[ci % FILLS.length],
          };
        }),
      );
  }, [monthQ.data, groupsQ.data, income]);
  return { jars, isLoading: groupsQ.isLoading };
}
