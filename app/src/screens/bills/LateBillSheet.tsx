// A late bill: was it paid? The charges that could be its payment come first,
// then Skip this one, Add the payment now, and Change the bill.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { useDispatch } from '@actual-app/web/src/redux';

import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Button, Money } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

import { likelyPayments, type Candidate, type Match } from './bills';
import type { Bill } from './useBills';

/** Links a charge to a bill as the payment due on `due`, then moves the bill on past that date. */
export async function linkPayment(billId: string, transactionId: string, due: string) {
  await send('transactions-batch-update', { updated: [{ id: transactionId, schedule: billId }] } as never);
  const { data } = (await aqlQuery(q('schedules').filter({ id: billId }).select(['next_date']))) as { data: Array<{ next_date: string | null }> };
  if (data[0]?.next_date && data[0].next_date <= due) await send('schedule/skip-next-date', { id: billId });
}

export function useLikelyPayments(bill: Bill | null) {
  const [matches, setMatches] = useState<Match[] | null>(null);
  useEffect(() => {
    if (!bill) return;
    let cancelled = false;
    const from = monthUtils.subDays(bill.schedule.next_date, 10);
    void (
      aqlQuery(
        q('transactions')
          .filter({ schedule: null, transfer_id: null, date: { $gte: from }, amount: { $lt: 0 } })
          .options({ splits: 'none' })
          .select(['id', 'date', 'amount', 'payee', 'account']),
      ) as Promise<{ data: Candidate[] }>
    )
      .then(({ data }) => {
        if (cancelled) return;
        setMatches(
          likelyPayments(
            { next_date: bill.schedule.next_date, amount: bill.amount, amountOp: bill.schedule._amountOp, payee: bill.schedule._payee ?? null, account: bill.schedule._account ?? null },
            data,
          ),
        );
      })
      .catch(() => !cancelled && setMatches([]));
    return () => {
      cancelled = true;
    };
  }, [bill]);
  return matches;
}

export function LateBillSheet({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const showError = useShowError();
  const locale = useLocale();
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const matches = useLikelyPayments(bill);
  const [busy, setBusy] = useState<string | null>(null);
  const due = bill.schedule.next_date;
  const day = (d: string) => monthUtils.format(d, 'EEE MMM d', locale);
  const done = (message: string) => {
    haptic('confirm');
    dispatch(addNotification({ notification: { type: 'message', message } }));
    onClose();
  };

  const run = async (key: string, work: () => Promise<unknown>, message: string, failed: string) => {
    setBusy(key);
    try {
      await work();
      done(message);
    } catch (e) {
      showError(failed, e);
    } finally {
      setBusy(null);
    }
  };

  const why = (m: Match) => {
    const days = monthUtils.differenceInCalendarDays(m.date, due);
    switch (m.reason) {
      case 'exact':
        return t('Same payee and amount');
      case 'late':
        return days > 0
          ? t('Same payee and amount, {{count}} days after the date', { count: days })
          : t('Same payee and amount, {{count}} days before the date', { count: -days });
      case 'amount':
        return t('Same payee, a different amount');
      case 'name':
        return t('Close amount, under another name');
    }
  };

  return (
    <Sheet title={t('{{name}} was due {{day}}', { name: bill.name, day: day(due) })} onClose={onClose} testId="late-bill">
      <div className="s-bill-late">
        <p className="s-hint" style={{ margin: '0 16px' }}>
          <Money value={bill.amount} />
          {bill.accountName ? ` ${t('from {{account}}', { account: bill.accountName })}` : ''}
        </p>

        {matches === null ? null : matches.length > 0 ? (
          <div className="s-bill-matches">
            <span className="s-label">{t('Is one of these the payment?')}</span>
            {matches.map((m, i) => (
              <div key={m.id} className="s-bill-match" data-testid={`match-${m.id}`}>
                <span className="s-bill-match-text">
                  <span>{payees.find(p => p.id === m.payee)?.name ?? t('No payee')}</span>
                  <span className="s-hint">{[day(m.date), accounts.find(a => a.id === m.account)?.name].filter(Boolean).join(' · ')}</span>
                  <span className={i === 0 ? 't-volt s-hint' : 's-hint'}>{why(m)}</span>
                </span>
                <span className="s-bill-match-side">
                  <Money value={Math.abs(m.amount)} />
                  <Button
                    variant={i === 0 ? 'primary' : 'secondary'}
                    busy={busy === m.id}
                    onClick={() =>
                      void run(m.id, () => linkPayment(bill.id, m.id, due), t('Linked it to {{name}}.', { name: bill.name }), t('Couldn’t link the payment.'))
                    }
                  >
                    {t('Link')}
                  </Button>
                </span>
              </div>
            ))}
            <p className="s-hint" style={{ margin: 0 }}>
              {t('A charge links itself when the payee, account and amount match within 2 days of the date. These didn’t, so they waited for you.')}
            </p>
          </div>
        ) : (
          <p className="s-hint" style={{ margin: '0 16px' }}>{t('No charge looks like this payment yet.')}</p>
        )}

        <div className="s-actions-list">
          <button
            type="button"
            className="s-action"
            disabled={!!busy}
            data-testid="skip-bill"
            onClick={() =>
              void run('skip', () => send('schedule/skip-next-date', { id: bill.id }), t('Skipped this {{name}}.', { name: bill.name }), t('Couldn’t skip the bill.'))
            }
          >
            <Icon name="redo" size={18} />
            <span className="s-action-text">
              <span>{t('Skip this one')}</span>
              <span className="s-hint">{t('Nothing to pay this time. The bill moves to its next date.')}</span>
            </span>
          </button>
          {bill.schedule._account && (
            <button
              type="button"
              className="s-action"
              disabled={!!busy}
              data-testid="post-bill"
              onClick={() =>
                void run(
                  'post',
                  () => send('schedule/post-transaction', { id: bill.id, today: true }),
                  t('Added the {{name}} payment.', { name: bill.name }),
                  t('Couldn’t add the payment.'),
                )
              }
            >
              <Icon name="plus" size={18} />
              <span className="s-action-text">
                <span>{t('Add the payment now')}</span>
                <span className="s-hint">{t('Adds it to {{account}} for today, linked to this bill.', { account: bill.accountName ?? '' })}</span>
              </span>
            </button>
          )}
          <button
            type="button"
            className="s-action"
            disabled={!!busy}
            onClick={() => {
              onClose();
              navigate(`/bills/${bill.id}/edit`);
            }}
          >
            <Icon name="edit" size={18} />
            <span className="s-action-text">
              <span>{t('Change the bill')}</span>
              <span className="s-hint">{t('Amount, date, how often, or how it matches.')}</span>
            </span>
          </button>
        </div>
      </div>
    </Sheet>
  );
}
