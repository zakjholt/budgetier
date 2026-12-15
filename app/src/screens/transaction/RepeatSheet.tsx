// "Repeat this": turns a charge into a bill (an Actual schedule) for the same
// payee and account, every week, month or year from this charge's date.
// The charge itself is marked as the first one paid.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { RecurConfig, TransactionEntity } from '@actual-app/core/types/models';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { useDispatch } from '@actual-app/web/src/redux';

import { haptic } from '../../ui/haptics';
import { Button, Label, Segmented } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

export type Every = 'weekly' | 'monthly' | 'yearly';

export function billConditions(tx: Pick<TransactionEntity, 'date' | 'payee' | 'account' | 'amount'>, every: Every, approx: boolean) {
  const date: RecurConfig = {
    start: tx.date,
    frequency: every,
    interval: 1,
    patterns: [],
    skipWeekend: false,
    weekendSolveMode: 'after',
    endMode: 'never',
  };
  return [
    { op: 'is', field: 'payee', value: tx.payee },
    { op: 'is', field: 'account', value: tx.account },
    { op: approx ? 'isapprox' : 'is', field: 'amount', value: tx.amount },
    { op: 'isapprox', field: 'date', value: date },
  ];
}

export function RepeatSheet({ transaction, payeeName, onClose }: { transaction: TransactionEntity; payeeName: string; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const format = useFormat();
  const locale = useLocale();
  const [every, setEvery] = useState<Every>('monthly');
  const [approx, setApprox] = useState<'exact' | 'about'>('exact');
  const [busy, setBusy] = useState(false);
  const amount = format(Math.abs(transaction.amount), 'financial');

  const add = async () => {
    setBusy(true);
    try {
      const id = (await send('schedule/create', {
        schedule: { posts_transaction: false },
        conditions: billConditions(transaction, every, approx === 'about'),
      } as never)) as string;
      await send('transactions-batch-update', { updated: [{ id: transaction.id, schedule: id }] } as never);
      // This charge paid the first one, so the bill's next date moves on.
      const { data } = (await aqlQuery(q('schedules').filter({ id }).select(['next_date']))) as { data: Array<{ next_date: string | null }> };
      if (data[0]?.next_date && data[0].next_date <= transaction.date) await send('schedule/skip-next-date', { id });
      haptic('confirm');
      dispatch(
        addNotification({
          notification: {
            type: 'message',
            message: t('Added a bill for {{payee}}.', { payee: payeeName }),
            button: { title: t('See bills'), action: () => navigate('/bills') },
          },
        }),
      );
      onClose();
    } catch (e) {
      dispatch(addNotification({ notification: { type: 'error', message: t('Couldn’t add the bill: {{error}}', { error: e instanceof Error ? e.message : String(e) }) } }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title={t('Repeat {{payee}}?', { payee: payeeName })} onClose={onClose} testId="repeat-sheet">
      <div style={{ display: 'grid', gap: 16, padding: '4px 16px 16px' }}>
        <div style={{ display: 'grid', gap: 8 }}>
          <Label>{t('How often')}</Label>
          <Segmented
            label={t('How often')}
            value={every}
            onChange={setEvery}
            options={[
              { value: 'weekly', label: t('Weekly') },
              { value: 'monthly', label: t('Monthly') },
              { value: 'yearly', label: t('Yearly') },
            ]}
          />
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          <Label>{t('Amount')}</Label>
          <Segmented
            label={t('Amount')}
            value={approx}
            onChange={setApprox}
            options={[
              { value: 'exact', label: t('Exactly {{amount}}', { amount }) },
              { value: 'about', label: t('About {{amount}}', { amount }) },
            ]}
          />
        </div>
        <p className="s-hint" style={{ margin: 0 }}>
          {t('Starting {{date}}. This charge counts as the first one paid.', { date: monthUtils.format(transaction.date, 'MMM d, yyyy', locale) })}
        </p>
        <Button variant="primary" block busy={busy} onClick={() => void add()} data-testid="add-bill">
          {t('Add bill')}
        </Button>
      </div>
    </Sheet>
  );
}
