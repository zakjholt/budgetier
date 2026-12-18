// Scanned receipts in the app: the ones waiting, what each could be matched
// to, and linking them as their charges post.
import { useEffect, useMemo, useState } from 'react';

import { q } from '@actual-app/core/shared/query';

import { useQuery } from '@actual-app/web/src/hooks/useQuery';

import type { MatchTx } from '../match';
import { localDay } from '../parse';

import type { Scan } from './matchScan';
import { WINDOW } from './matchScan';
import { linkScans, parseScanNote, SCAN_PREFIX, scanMatches } from './scans';

/** Days after its date that a receipt with no charge in sight needs a look (paid cash?). */
export const STALE_DAYS = WINDOW.after + 4;

/** Waiting scanned receipts, newest first, kept live as notes change on any device. */
export function useScans(): Scan[] | null {
  // Ids can't be filtered with $like, and the notes table is small.
  const { data } = useQuery<{ id: string; note: string | null }>(() => q('notes').select(['id', 'note']), []);
  return useMemo(() => {
    if (!data) return null;
    return data
      .filter(row => row.id.startsWith(SCAN_PREFIX))
      .map(row => parseScanNote(row.note))
      .filter((s): s is Scan => s !== null)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [data]);
}

function shift(day: string, by: number) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

/** Charges from the oldest waiting receipt on, followed live, so a new one is noticed. */
function useRecentCharges(scans: Scan[] | null) {
  const from = scans && scans.length > 0 ? shift(scans.map(s => s.date).sort()[0], -WINDOW.before) : null;
  const { data } = useQuery<{ id: string; amount: number; date: string }>(
    () => (from ? q('transactions').filter({ date: { $gte: from }, amount: { $lt: 0 }, is_child: false }).select(['id', 'amount', 'date']) : null),
    [from],
  );
  return from ? data : null;
}

export type ScanStatus = { choices: Map<string, MatchTx[]>; txs: MatchTx[]; taken: Set<string> };

/** For each waiting receipt, the charges it could be. */
export function useScanStatus(scans: Scan[] | null): ScanStatus | null {
  const charges = useRecentCharges(scans);
  const [status, setStatus] = useState<ScanStatus | null>(null);
  useEffect(() => {
    if (!scans) return;
    let live = true;
    void scanMatches(scans)
      .then(r => live && setStatus({ choices: r.choices, txs: r.txs, taken: r.taken }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [scans, charges]);
  return status;
}

/** Waiting receipts that need a look: a few charges could be it, or none has come. */
export function needsLook(scan: Scan, status: ScanStatus | null, today: string) {
  if (status?.choices.has(scan.id)) return 'pick' as const;
  if (shift(scan.date, STALE_DAYS) < today) return 'stale' as const;
  return null;
}

/** Today, as YYYY-MM-DD, fixed for as long as the component is shown. */
export function useToday() {
  const [today] = useState(() => localDay(Date.now()));
  return today;
}

export function useScansNeedingYou(): number {
  const today = useToday();
  const scans = useScans();
  const status = useScanStatus(scans);
  return (scans ?? []).filter(s => needsLook(s, status, today)).length;
}

/**
 * Links waiting receipts to their charges as the charges arrive: from bank
 * sync, another device, or typed in. Mounted once while a budget is open.
 */
export function useScanAutoLink() {
  const scans = useScans();
  const charges = useRecentCharges(scans);
  const waiting = scans?.length ?? 0;
  useEffect(() => {
    if (waiting === 0 || !charges) return;
    const timer = setTimeout(() => void linkScans().catch(() => undefined), 1500);
    return () => clearTimeout(timer);
  }, [waiting, charges]);
}
