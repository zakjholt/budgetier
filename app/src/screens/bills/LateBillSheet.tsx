// A late bill: was it paid? The charges that could be its payment come first,
// then Skip this one, Add the payment now, and Change the bill.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { useShowError } from '../../ui/errors';
import { Icon } from '../../ui/icons';
import { Button, Money } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

import { useBillActions } from './useBillActions';

import { likelyPayments, type Candidate, type Match } from './bills';
import type { Bill } from './useBills';

export function useLikelyPayments(bill: Bill | null) {
  const [matches, setMatches] = useState<Match[] | null>(null);
  useEffect(() => {
    if (!bill) return;
    let cancelled = false;
    const from = monthUtils.subDays(bill.schedule.next_date, 10);
    void (
      aqlQuery(
        q('transactions')
          .filter({ schedule: null, transfer_id: null, date: { $gte: from }, amount: bill.outgoing ? { $lt: 0 } : { $gt: 0 } })
          .options({ splits: 'none' })
          .select(['id', 'date', 'amount', 'payee', 'account']),
      ) as Promise<{ data: Candidate[] }>
    )
      .then(({ data }) => {
        if (cancelled) return;
        setMatches(
          likelyPayments(
            { next_date: bill.schedule.next_date, amount: bill.amount, amountOp: bill.schedule._amountOp, payee: bill.schedule._payee ?? null, account: bill.schedule._account ?? null, outgoing: bill.outgoing },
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
  const showError = useShowError();
  const locale = useLocale();
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const matches = useLikelyPayments(bill);
  const [busy, setBusy] = useState<string | null>(null);
  const due = bill.schedule.next_date;
  const day = (d: string) => monthUtils.format(d, 'EEE MMM d', locale);
  const actions = useBillActions();

  // Each step records itself in Recent changes and toasts with Undo.
  const run = async (key: string, work: () => Promise<unknown>, failed: string) => {
    setBusy(key);
    try {
      await work();
      onClose();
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
        return t('Close amount, from another payee');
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
                      void run(
                        m.id,
                        () => actions.link(bill, { id: m.id, date: m.date, amount: m.amount, payeeName: payees.find(p => p.id === m.payee)?.name ?? null }),
                        t('Couldn’t link the payment.'),
                      )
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
              void run('skip', () => actions.skip(bill), t('Couldn’t skip the bill.'))
            }
          >
            <Icon name="redo" size={18} />
            <span className="s-action-text">
              <span>{t('Skip this one')}</span>
              <span className="s-hint">{t('Nothing to pay this time. The bill moves to its next date.')}</span>
            </span>
          </button>
          {bill.schedule._account && !bill.accountClosed && (
            <button
              type="button"
              className="s-action"
              disabled={!!busy}
              data-testid="post-bill"
              onClick={() =>
                void run('post', () => actions.post(bill), t('Couldn’t add the payment.'))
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
