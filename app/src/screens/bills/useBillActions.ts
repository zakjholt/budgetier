// Skip, link and add a bill's payment, each run through budgetier/run so
// every cell it writes is recorded: the step lands in Recent changes and its
// toast offers Undo, which puts the bill's date and the payment back.
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { useChanges } from '../../changes/ChangesProvider';
import type { BillLine } from '../../changes/journal';
import { mergeCells, type Cell } from '../../changes/model';
import { haptic } from '../../ui/haptics';

type Run = { changes: Cell[]; result: unknown };

async function run(name: string, args: unknown): Promise<Cell[]> {
  const { changes } = (await send('budgetier/run' as never, { name, args } as never)) as Run;
  return changes ?? [];
}

async function nextDateOf(id: string): Promise<string | null> {
  const { data } = (await aqlQuery(q('schedules').filter({ id }).select(['next_date']))) as { data: Array<{ next_date: string | null }> };
  return data[0]?.next_date ?? null;
}

/** A payment posted for a bill is a new transaction: undo deletes it. */
export function withNewRowsDeletable(cells: Cell[]): Cell[] {
  const rows = new Set(cells.filter(c => c.dataset === 'transactions').map(c => c.row));
  const extra: Cell[] = [];
  for (const row of rows) {
    if (!cells.some(c => c.dataset === 'transactions' && c.row === row && c.column === 'tombstone')) {
      extra.push({ dataset: 'transactions', row, column: 'tombstone', before: 1, after: 0 });
    }
  }
  return [...cells, ...extra];
}

export function useBillActions() {
  const { t } = useTranslation();
  const locale = useLocale();
  const format = useFormat();
  const { recordBill } = useChanges();
  const day = useCallback((d: string | null) => (d ? monthUtils.format(d, 'EEE MMM d, yyyy', locale) : t('None, it ended')), [locale, t]);

  const dateLine = useCallback(
    (before: string | null, after: string | null): BillLine => ({ key: 'next', label: t('Next date'), before: day(before), after: day(after) }),
    [day, t],
  );

  /** Moves the bill on past its next date: nothing to pay this time. */
  const skip = useCallback(
    async (bill: { id: string; name: string }) => {
      const before = await nextDateOf(bill.id);
      const cells = await run('schedule/skip-next-date', { id: bill.id });
      const after = await nextDateOf(bill.id);
      haptic('confirm');
      recordBill(cells, { label: t('Skipped {{name}}', { name: bill.name }), done: t('Skipped this {{name}}.', { name: bill.name }), lines: [dateLine(before, after)] });
    },
    [dateLine, recordBill, t],
  );

  /** Links a charge as the payment due on the bill's next date, then moves the bill on past it. */
  const link = useCallback(
    async (bill: { id: string; name: string }, charge: { id: string; date: string; amount: number; payeeName: string | null }) => {
      const before = await nextDateOf(bill.id);
      let cells = await run('transactions-batch-update', { updated: [{ id: charge.id, schedule: bill.id }] });
      const now = await nextDateOf(bill.id);
      if (now && before && now <= before) cells = mergeCells([cells, await run('schedule/skip-next-date', { id: bill.id })]);
      const after = await nextDateOf(bill.id);
      haptic('confirm');
      recordBill(cells, {
        label: t('Linked a payment to {{name}}', { name: bill.name }),
        done: t('Linked it to {{name}}.', { name: bill.name }),
        lines: [
          {
            key: 'payment',
            label: t('Payment'),
            before: t('Not linked'),
            after: [charge.payeeName, monthUtils.format(charge.date, 'MMM d', locale), format(Math.abs(charge.amount), 'financial')].filter(Boolean).join(' · '),
          },
          dateLine(before, after),
        ],
      });
    },
    [dateLine, format, locale, recordBill, t],
  );

  /** Adds the bill's payment to its account for today, linked to the bill. */
  const post = useCallback(
    async (bill: { id: string; name: string; amount: number }) => {
      const before = await nextDateOf(bill.id);
      const cells = withNewRowsDeletable(await run('schedule/post-transaction', { id: bill.id, today: true }));
      const after = await nextDateOf(bill.id);
      haptic('confirm');
      recordBill(cells, {
        label: t('Added the {{name}} payment', { name: bill.name }),
        done: t('Added the {{name}} payment.', { name: bill.name }),
        lines: [{ key: 'payment', label: t('Payment'), before: t('None'), after: t('{{amount}} today', { amount: format(bill.amount, 'financial') }) }, dateLine(before, after)],
      });
    },
    [dateLine, format, recordBill, t],
  );

  return { skip, link, post };
}
