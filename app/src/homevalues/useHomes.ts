// The tracked homes and this month's RentCast checks, kept up to date as
// notes change on this device or arrive from another.
import { useMemo } from 'react';

import { q } from '@actual-app/core/shared/query';

import { useQuery } from '@actual-app/web/src/hooks/useQuery';

import { homesFromNotes, needsYou, usageFromNotes } from './homes';

function useNotes() {
  return useQuery<{ id: string; note: string | null }>(() => q('notes').select(['id', 'note']), []);
}

export function useHomes() {
  const { data, isLoading } = useNotes();
  return useMemo(
    () => ({ homes: homesFromNotes(data), usage: usageFromNotes(data), loading: isLoading && !data }),
    [data, isLoading],
  );
}

/** How many tracked homes, in these open accounts, are waiting on you. */
export function useHomesNeedingYou(openAccounts: ReadonlySet<string>) {
  const { homes } = useHomes();
  return useMemo(() => [...homes.entries()].filter(([id, h]) => openAccounts.has(id) && needsYou(h)).length, [homes, openAccounts]);
}
