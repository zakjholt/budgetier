// Sort new charges: every charge that needs a category on one screen. Those
// whose payee has a usual category file with one tap (or all at once); the
// rest open the category picker; one you're not sure of can wait under
// Later. Picking a category for a payee carries to its other charges here,
// and the question about always filing that payee there waits on this
// screen instead of following you around as a toast.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { TransactionEntity } from '@actual-app/core/types/models';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { useTransactions } from '@actual-app/web/src/hooks/useTransactions';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { uncategorizedTransactions } from '@actual-app/web/src/queries';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { useDispatch } from '@actual-app/web/src/redux';

import { useChanges } from '../../changes/ChangesProvider';
import { useShowError } from '../../ui/errors';
import { Button, Empty, Header, Loading, Money, Screen, Section } from '../../ui/kit';
import { CategoryPicker } from '../transaction/CategoryPicker';
import { addCategoryRule, payeeHasCategoryRule, payeeSpentBefore } from '../transaction/offerRule';
import { suggest } from './sortCharges';

const HISTORY = 12;

export type SortState = { month?: string };

type Ask = { payee: string; category: string; payeeName: string; categoryName: string };

export function SortScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const showError = useShowError();
  const locale = useLocale();
  const changes = useChanges();
  const { state } = useLocation() as { state: SortState | null };
  const month = state?.month ?? monthUtils.currentMonth();
  const [showHidden] = useLocalPref('budget.showHiddenCategories');
  const { data: { grouped: groups = [], list: categories = [] } = { grouped: [], list: [] } } = useCategories();
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();

  const query = useMemo(
    () => uncategorizedTransactions().filter({ date: { $lte: monthUtils.lastDayOfMonth(month) } }).select('*'),
    [month],
  );
  const { transactions: waiting, isPending } = useTransactions({ query, options: { pageSize: 1000 } });

  const [later, setLater] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [filed, setFiled] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<Map<string, Array<string | null>>>(new Map());
  const [picking, setPicking] = useState<TransactionEntity | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);

  // What's still here: filed ones leave at once, before the list refreshes.
  const rows = useMemo(() => waiting.filter(tx => !filed.has(tx.id) && !tx.is_parent), [waiting, filed]);

  // Where each payee's recent charges went.
  const payeeIds = useMemo(() => [...new Set(rows.map(r => r.payee).filter((p): p is string => !!p))].sort(), [rows]);
  const payeeKey = payeeIds.join(',');
  useEffect(() => {
    if (!payeeIds.length) return;
    let cancelled = false;
    void aqlQuery(
      q('transactions')
        .filter({ payee: { $oneof: payeeIds }, category: { $ne: null } })
        .options({ splits: 'inline' })
        .orderBy({ date: 'desc' })
        .limit(HISTORY * payeeIds.length * 4)
        .select(['payee', 'category']),
    ).then(({ data }) => {
      if (cancelled) return;
      const map = new Map<string, Array<string | null>>();
      for (const r of data as Array<{ payee: string; category: string }>) {
        const list = map.get(r.payee) ?? [];
        if (list.length < HISTORY) list.push(r.category);
        map.set(r.payee, list);
      }
      setHistory(map);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payeeKey]);

  const suggestions = useMemo(() => suggest(rows, picked, history), [rows, picked, history]);
  const catName = (id: string) => categories.find(c => c.id === id)?.name ?? '';
  const payeeName = (id: string | null | undefined) => (id ? payees.find(p => p.id === id)?.name : undefined) ?? t('No payee');
  const accountName = (id: string | null | undefined) => (id ? accounts.find(a => a.id === id)?.name : undefined) ?? '';
  const day = (date: string) => monthUtils.format(date, 'EEE MMM d', locale);

  const ready = rows.filter(r => !later.has(r.id) && suggestions.has(r.id));
  const needs = rows.filter(r => !later.has(r.id) && !suggestions.has(r.id));
  const waitingLater = rows.filter(r => later.has(r.id));

  const file = async (list: Array<{ tx: TransactionEntity; category: string }>) => {
    if (!list.length || busy) return;
    setBusy(true);
    try {
      await send('transactions-batch-update', { updated: list.map(({ tx, category }) => ({ id: tx.id, category })) });
      setFiled(prev => new Set([...prev, ...list.map(l => l.tx.id)]));
      setPicked(prev => {
        const next = new Map(prev);
        for (const { tx, category } of list) if (tx.payee) next.set(tx.payee, category);
        return next;
      });
      const entry = changes.recordChange({
        label: list.length === 1 ? t('Sorted a charge from {{payee}}', { payee: payeeName(list[0].tx.payee) }) : t('Sorted {{count}} charges', { count: list.length }),
        source: 'transactions',
        kind: 'transactions',
        tx: {
          kind: 'edit',
          field: 'category',
          rows: list.map(({ tx, category }) => ({ id: tx.id, ...changes.txInfo(tx), before: { category: tx.category ?? null }, after: { category } })),
        },
      });
      const message =
        list.length === 1
          ? t('Filed {{payee}} in {{category}}.', { payee: payeeName(list[0].tx.payee), category: catName(list[0].category) })
          : t('Filed {{count}} charges.', { count: list.length });
      dispatch(
        addNotification({
          notification: {
            type: 'message',
            message,
            ...(entry ? { button: { title: t('Undo'), action: () => void changes.undoEntry(entry).then(() => setFiled(new Set())) } } : {}),
          },
        }),
      );
      // One payee: ask here whether it always goes there, from its second charge on.
      const payees = new Set(list.map(l => l.tx.payee));
      const first = list[0];
      if (payees.size === 1 && first.tx.payee && new Set(list.map(l => l.category)).size === 1) {
        const [hasRule, before] = await Promise.all([payeeHasCategoryRule(first.tx.payee), payeeSpentBefore(first.tx.payee, first.tx.id)]);
        const transfer = payeesListHasTransfer(first.tx.payee);
        if (!hasRule && before && !transfer) {
          setAsk({ payee: first.tx.payee, category: first.category, payeeName: payeeName(first.tx.payee), categoryName: catName(first.category) });
        }
      }
    } catch (e) {
      showError(t('Couldn’t file those charges. Nothing was changed.'), e);
    } finally {
      setBusy(false);
    }
  };
  const payeesListHasTransfer = (id: string) => !!payees.find(p => p.id === id)?.transfer_acct;

  const always = async () => {
    if (!ask) return;
    const { payee, category, payeeName: p, categoryName: c } = ask;
    setAsk(null);
    try {
      await addCategoryRule({ payee, category });
      dispatch(addNotification({ notification: { type: 'message', message: t('New charges from {{payee}} will go to {{category}}.', { payee: p, category: c }) } }));
    } catch (e) {
      showError(t('Couldn’t save that rule.'), e);
    }
  };

  const row = (tx: TransactionEntity, kind: 'ready' | 'needs' | 'later') => {
    const s = suggestions.get(tx.id);
    const sub = [day(tx.date), accountName(tx.account)];
    if (kind === 'ready' && s) sub.push(s.why === 'picked' ? t('like the one you just sorted') : t('where it usually goes'));
    if (tx.is_child) sub.push(t('part of a split'));
    return (
      <div key={tx.id} className="s-listrow s-sort-row" data-testid={`sort-${tx.id}`}>
        <button type="button" className="s-sort-open" onClick={() => setPicking(tx)} aria-label={t('Choose a category for {{payee}}', { payee: payeeName(tx.payee) })}>
          <span className="s-listrow-text">
            <span className="s-listrow-title">{payeeName(tx.payee)}</span>
            <span className="s-listrow-sub">{sub.filter(Boolean).join(' · ')}</span>
          </span>
          <Money value={tx.amount} />
        </button>
        <span className="s-sort-actions">
          {kind === 'ready' && s ? (
            <Button variant="secondary" onClick={() => void file([{ tx, category: s.category }])} disabled={busy} data-testid="sort-file">
              {catName(s.category)}
            </Button>
          ) : (
            <Button variant="ghost" onClick={() => setPicking(tx)} disabled={busy} data-testid="sort-pick">
              {t('Pick')}
            </Button>
          )}
          {kind === 'later' ? (
            <button type="button" className="s-link" onClick={() => setLater(prev => new Set([...prev].filter(id => id !== tx.id)))}>
              {t('Back')}
            </button>
          ) : (
            <button type="button" className="s-link" onClick={() => setLater(prev => new Set([...prev, tx.id]))} data-testid="sort-later">
              {t('Later')}
            </button>
          )}
        </span>
      </div>
    );
  };

  const total = rows.reduce((sum, r) => sum + (r.amount ?? 0), 0);

  return (
    <Screen testId="sort-screen" header={<Header back backLabel={t('Budget')} title={t('Sort new charges')} />}>
      {isPending && !waiting.length ? (
        <Loading />
      ) : !rows.length ? (
        <Empty icon="check" title={t('Everything is sorted')}>
          <p>{t('Every charge has a category, so each category shows what it really spent.')}</p>
          <Button variant="primary" onClick={() => navigate('/budget')}>
            {t('Back to the budget')}
          </Button>
        </Empty>
      ) : (
        <>
          <section className="s-card">
            <div className="s-card-head">
              <span className="s-bill-soon">
                <span className="s-label">
                  {rows.length === 1 ? t('1 charge needs a category') : t('{{count}} charges need a category', { count: rows.length })}
                </span>
                <Money value={total} className="s-bill-soon-total" />
              </span>
            </div>
          </section>

          {ask && (
            <div className="s-banner s-banner-wire s-sort-ask" role="status" data-testid="sort-ask">
              <div>
                {t('Always put {{payee}} in {{category}}?', { payee: ask.payeeName, category: ask.categoryName })}
                <div className="s-sort-ask-actions">
                  <Button variant="secondary" onClick={() => void always()} data-testid="sort-always">
                    {t('Always')}
                  </Button>
                  <button type="button" className="s-link" onClick={() => setAsk(null)}>
                    {t('Just this time')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {ready.length > 0 && (
            <Section title={t('Ready to file')}>
              {ready.map(tx => row(tx, 'ready'))}
            </Section>
          )}
          {ready.length > 1 && (
            <div className="s-sort-all">
              <Button
                variant="primary"
                block
                busy={busy}
                onClick={() => void file(ready.map(tx => ({ tx, category: suggestions.get(tx.id)!.category })))}
                data-testid="sort-file-all"
              >
                {t('File these {{count}}', { count: ready.length })}
              </Button>
            </div>
          )}
          {needs.length > 0 && <Section title={t('Needs you')}>{needs.map(tx => row(tx, 'needs'))}</Section>}
          {waitingLater.length > 0 && <Section title={t('Later')}>{waitingLater.map(tx => row(tx, 'later'))}</Section>}
          <p className="s-hint s-sort-hint">
            {t('Tap a charge to choose another category. Later keeps it here for another time.')}
          </p>
        </>
      )}
      {picking && (
        <CategoryPicker
          groups={groups}
          showHidden={!!showHidden}
          month={monthUtils.monthFromDate(picking.date)}
          payeeId={picking.payee}
          payeeName={payeeName(picking.payee)}
          amount={picking.amount}
          selected={suggestions.get(picking.id)?.category ?? null}
          onSelect={id => {
            const tx = picking;
            setPicking(null);
            if (id) void file([{ tx, category: id }]);
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </Screen>
  );
}
