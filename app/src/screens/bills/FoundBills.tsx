// "Looks like a bill": the charges that repeat and have no bill yet, at the
// top of Bills. Add makes the bill in one tap (and offers Undo); "Not a bill"
// stops the payee coming back, on every phone.
import { useCallback, useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import * as monthUtils from '@actual-app/core/shared/months';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Button } from '../../ui/kit';

import { createBill, deleteBill, findBills, markNotBill } from './findBills';
import type { Cadence, Recurring } from './recurring';

export function cadenceWord(t: TFunction, cadence: Cadence) {
  switch (cadence) {
    case 'weekly':
      return t('weekly');
    case 'biweekly':
      return t('every 2 weeks');
    case 'monthly':
      return t('monthly');
    case 'quarterly':
      return t('every 3 months');
    case 'yearly':
      return t('yearly');
  }
}

/** Charges that repeat with no bill yet; `version` looks again when it changes. */
export function useFoundBills(version: unknown) {
  const [found, setFound] = useState<Recurring[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void findBills()
      .then(list => !cancelled && setFound(list))
      .catch(() => !cancelled && setFound([]));
    return () => {
      cancelled = true;
    };
  }, [version, tick]);
  const refresh = useCallback(() => setTick(n => n + 1), []);
  return { found, refresh };
}

export function FoundBills({ version }: { version: unknown }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const format = useFormat();
  const dispatch = useDispatch();
  const showError = useShowError();
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const { data: { list: categories } = { list: [] } } = useCategories();
  const { found, refresh } = useFoundBills(version);
  const [busy, setBusy] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  if (!found?.length) return null;

  const payeeName = (id: string) => payees.find(p => p.id === id)?.name ?? t('Bill');
  const money = (cents: number) => format(cents, 'financial');

  const add = async (r: Recurring) => {
    setBusy(r.payee);
    try {
      const charges = r.charges.map(c => c.id);
      const id = await createBill({ payee: r.payee, account: r.account, cadence: r.cadence, amount: r.amount, approx: r.approx, next: r.next, category: r.category, charges });
      haptic('confirm');
      const name = payeeName(r.payee);
      dispatch(
        addNotification({
          notification: {
            type: 'message',
            timeout: 10000,
            message: t('Added {{name}} to your bills.', { name }),
            button: {
              title: t('Undo'),
              action: async () => {
                try {
                  await deleteBill(id, charges);
                  refresh();
                } catch (e) {
                  showError(t('Couldn’t take the bill back.'), e);
                }
              },
            },
          },
        }),
      );
      refresh();
    } catch (e) {
      showError(t('Couldn’t add the bill.'), e);
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async (r: Recurring) => {
    setBusy(r.payee);
    try {
      await markNotBill(r.payee);
      refresh();
    } catch (e) {
      showError(t('Couldn’t save that.'), e);
    } finally {
      setBusy(null);
    }
  };

  const shown = more ? found : found.slice(0, 3);
  return (
    <section className="s-card s-found-bills" data-testid="found-bills">
      <span className="s-label t-volt s-found-bills-head">
        <Icon name="repeat" size={13} /> {found.length === 1 ? t('This looks like a bill') : t('These look like bills')}
      </span>
      {shown.map(r => {
        const account = accounts.find(a => a.id === r.account)?.name;
        const category = categories.find(c => c.id === r.category)?.name;
        const amount = r.approx ? t('about {{amount}}', { amount: money(r.amount) }) : money(r.amount);
        return (
          <div key={r.payee} className="s-found-bill" data-testid={`found-${r.payee}`}>
            <div className="s-found-bill-text">
              <span className="s-listrow-title">{payeeName(r.payee)}</span>
              <span className="s-listrow-sub">
                {[`${amount} ${cadenceWord(t, r.cadence)}`, t('next {{day}}', { day: monthUtils.format(r.next, 'MMM d', locale) }), account, category].filter(Boolean).join(' · ')}
              </span>
              {r.priceChange && (
                <span className="s-hint">{t('Went up from {{from}} to {{to}} on the latest charge.', { from: money(r.priceChange.from), to: money(r.priceChange.to) })}</span>
              )}
              {r.range && <span className="s-hint">{t('Has been {{low}} to {{high}}.', { low: money(r.range.low), high: money(r.range.high) })}</span>}
            </div>
            <div className="s-found-bill-actions">
              <Button variant="primary" busy={busy === r.payee} disabled={!!busy} onClick={() => void add(r)} data-testid={`found-add-${r.payee}`}>
                {t('Add')}
              </Button>
              <button type="button" className="s-link" disabled={!!busy} onClick={() => void dismiss(r)} data-testid={`found-not-${r.payee}`}>
                {t('Not a bill')}
              </button>
            </div>
          </div>
        );
      })}
      {found.length > 3 && !more && (
        <button type="button" className="s-link" onClick={() => setMore(true)} data-testid="found-more">
          {t('Show {{count}} more', { count: found.length - 3 })}
        </button>
      )}
    </section>
  );
}
