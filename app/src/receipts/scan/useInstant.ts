// Receipt transactions waiting for the bank, in the app: the list, what each
// could be merged with, merging them as their charges arrive, and removing
// the ones whose charge never came.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { q } from '@actual-app/core/shared/query';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useQuery } from '@actual-app/web/src/hooks/useQuery';

import { useChanges } from '../../changes/ChangesProvider';
import { loadLinks, NOTE_PREFIX, parseLink } from '../store';
import type { ReceiptLink } from '../store';

import { bankChargesAround, cleanupStage, isLinked, isWaiting, mergeWaiting, planMerges, removeWaiting, shiftDay } from './instant';
import type { BankTx, ReceiptTx, Stage, Waiting } from './instant';
import { useToday } from './useScans';

/** Receipt transactions the bank hasn't confirmed yet, kept live from any device. */
export function useWaitingReceipts(): Waiting[] | null {
  const { data: notes } = useQuery<{ id: string; note: string | null }>(() => q('notes').select(['id', 'note']), []);
  const created = useMemo(() => {
    const map = new Map<string, ReceiptLink>();
    for (const row of notes ?? []) {
      if (!row.id.startsWith(NOTE_PREFIX)) continue;
      const link = parseLink(row.note);
      if (link?.source === 'scan' && link.created) map.set(row.id.slice(NOTE_PREFIX.length), link);
    }
    return map;
  }, [notes]);
  const ids = useMemo(() => [...created.keys()].sort(), [created]);
  const key = ids.join(',');
  const { data: txs } = useQuery<ReceiptTx>(
    () =>
      ids.length
        ? q('transactions')
            .filter({ id: { $oneof: ids } })
            .select(['id', 'account', 'date', 'amount', 'cleared', 'reconciled', 'imported_id', 'imported_payee', 'is_parent', 'category', 'payee'])
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  return useMemo(() => {
    if (!notes) return null;
    if (ids.length === 0) return [];
    if (!txs) return null;
    return txs
      .filter(tx => isWaiting(tx, created.get(tx.id)))
      .map(tx => ({ tx, link: created.get(tx.id)! }))
      .sort((a, b) => b.link.date.localeCompare(a.link.date));
  }, [created, ids.length, notes, txs]);
}

/** Bank charges from the oldest waiting receipt on, followed live, so a new one is noticed. */
function useChargesSince(waiting: Waiting[] | null) {
  const from = waiting && waiting.length ? shiftDay(waiting.map(w => w.link.date).sort()[0], -3) : null;
  const { data } = useQuery<{ id: string; amount: number; date: string; imported_id: string | null }>(
    () => (from ? q('transactions').filter({ date: { $gte: from }, amount: { $lt: 0 }, is_child: false }).select(['id', 'amount', 'date', 'imported_id']) : null),
    [from],
  );
  return from ? data : null;
}

export type WaitingStatus = { choices: Map<string, BankTx[]> };

/** For each waiting receipt, the bank charges a person could pick from. */
export function useWaitingStatus(waiting: Waiting[] | null): WaitingStatus | null {
  const charges = useChargesSince(waiting);
  const [status, setStatus] = useState<WaitingStatus | null>(null);
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    // A charge already linked to another receipt isn't one to pick.
    void Promise.all([bankChargesAround(waiting), loadLinks()])
      .then(([bank, { links }]) => planMerges(waiting, bank, new Set(links.keys())))
      .then(r => live && setStatus({ choices: r.choices }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [waiting, charges]);
  return status;
}

/** Where a waiting receipt stands, for its row and for Needs you. */
export function waitingLook(w: Waiting, status: WaitingStatus | null, today: string, linkedAccounts: ReadonlySet<string>): 'pick' | Stage {
  if (status?.choices.has(w.tx.id)) return 'pick';
  return cleanupStage(w.link.date, today, { linked: linkedAccounts.has(w.tx.account), kept: !!w.link.kept });
}

export function useLinkedAccounts() {
  const { data: accounts = [] } = useAccounts();
  return useMemo(() => new Set(accounts.filter(a => isLinked(a)).map(a => a.id)), [accounts]);
}

/** Waiting receipt transactions that need a look. */
export function useWaitingNeedingYou(): number {
  const today = useToday();
  const waiting = useWaitingReceipts();
  const status = useWaitingStatus(waiting);
  const linked = useLinkedAccounts();
  return (waiting ?? []).filter(w => waitingLook(w, status, today, linked)).length;
}

/**
 * Merges waiting receipts with their bank charges as the charges arrive:
 * from bank sync on this phone, a sync on another device, or desktop Actual.
 * Mounted once while a budget is open.
 */
export function useReceiptMerge() {
  const waiting = useWaitingReceipts();
  const charges = useChargesSince(waiting);
  const count = waiting?.length ?? 0;
  useEffect(() => {
    if (count === 0 || !charges) return;
    const timer = setTimeout(() => void mergeWaiting().catch(() => undefined), 1500);
    return () => clearTimeout(timer);
  }, [count, charges]);
}

/**
 * Removes receipts whose charge never came, 30 days on, and says so with
 * Undo. Mounted once inside Recent changes, so the removal is kept there.
 */
export function ReceiptUpkeep() {
  const { t } = useTranslation();
  const format = useFormat();
  const { recordTransactions, txInfo } = useChanges();
  const today = useToday();
  const waiting = useWaitingReceipts();
  const linked = useLinkedAccounts();
  const { data: accounts } = useAccounts();
  const busy = useRef(false);
  const due = useMemo(
    () => (accounts ? (waiting ?? []).filter(w => cleanupStage(w.link.date, today, { linked: linked.has(w.tx.account), kept: !!w.link.kept }) === 'remove') : []),
    [accounts, linked, today, waiting],
  );
  useEffect(() => {
    if (due.length === 0 || busy.current) return;
    busy.current = true;
    const timer = setTimeout(() => {
      void removeWaiting(due)
        .then(rows => {
          if (rows.length === 0) return;
          const top = due.map(w => rows.find(r => r.id === w.tx.id)).filter(Boolean) as Array<Record<string, unknown> & { id: string }>;
          const total = due.reduce((sum, w) => sum + w.tx.amount, 0);
          recordTransactions(
            {
              label: t('Removed receipts with no charge'),
              source: 'receipts',
              kind: 'transactions',
              tx: { kind: 'delete', rows: top.map(r => ({ id: r.id, ...txInfo(r), before: r, after: {} })), deleted: rows as never },
            },
            t('Removed {{count}} receipts with no charge, {{amount}} in total.', { count: due.length, amount: format(-total, 'financial') }),
          );
        })
        .catch(() => undefined)
        .finally(() => {
          busy.current = false;
        });
    }, 2000);
    return () => {
      clearTimeout(timer);
      busy.current = false;
    };
  }, [due, format, recordTransactions, t, txInfo]);
  return null;
}
