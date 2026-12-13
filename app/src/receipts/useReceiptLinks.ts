import { useMemo } from 'react';

import { q } from '@actual-app/core/shared/query';

import { useQuery } from '@actual-app/web/src/hooks/useQuery';

import { NOTE_PREFIX, parseLink } from './store';

/**
 * Ids of the transactions that have a receipt linked. It follows the notes
 * table live, so a link made or removed anywhere (this phone, another phone
 * after a sync) shows up straight away.
 */
export function useReceiptLinkIds(): ReadonlySet<string> {
  // Ids can't be filtered with $like, and the notes table is small.
  const { data } = useQuery<{ id: string; note: string | null }>(() => q('notes').select(['id', 'note']), []);
  return useMemo(() => {
    const ids = new Set<string>();
    for (const row of data ?? []) {
      if (row.id.startsWith(NOTE_PREFIX) && parseLink(row.note)) ids.add(row.id.slice(NOTE_PREFIX.length));
    }
    return ids;
  }, [data]);
}
