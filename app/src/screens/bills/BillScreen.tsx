// One bill's own page: when it's next due, the money set aside for it, how a
// payment links to it in one plain sentence, and the payments linked so far.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { useDispatch } from '@actual-app/web/src/redux';

import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Empty, Header, ListRow, Loading, Money, Screen, Section, cx } from '../../ui/kit';
import { ActionSheet } from '../../ui/Sheet';

import { hasBillGoal, setBillGoal, useTurnGoalsOn } from './billGoal';
import { amountRange, dateCondition, DATE_SLACK_DAYS } from './bills';
import { ReadyPill } from './BillsScreen';
import { LateBillSheet } from './LateBillSheet';
import { useBillActions } from './useBillActions';
import { useBills, type Bill } from './useBills';

type Payment = { id: string; date: string; amount: number };

/** Whether the category has a goal that sets money aside for this bill, kept up to date after a change. */
function useBillGoal(bill: Bill | undefined) {
  const { data: { list: categories } = { list: [] } } = useCategories();
  const category = categories.find(c => c.id === bill?.category);
  const name = bill?.schedule.name ?? null;
  const [on, setOn] = useState<boolean | null>(null);
  const turnGoalsOn = useTurnGoalsOn();
  const refresh = useCallback(async () => {
    if (!category || !name) return setOn(false);
    setOn(await hasBillGoal(category, name));
  }, [category, name]);
  useEffect(() => {
    void refresh().catch(() => setOn(false));
  }, [refresh]);

  const set = async (want: boolean) => {
    if (!bill || !category) return;
    await setBillGoal(category, { id: bill.id, name }, bill.payeeName ?? bill.name, want, categories);
    if (want) turnGoalsOn();
    await refresh();
  };
  return { on, set };
}

export function BillScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const showError = useShowError();
  const locale = useLocale();
  const { id } = useParams<{ id: string }>();
  const { bills, isLoading, balances } = useBills();
  const bill = bills.find(b => b.id === id);
  const goal = useBillGoal(bill);
  const actions = useBillActions();
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [late, setLate] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const nextDate = bill?.schedule.next_date;
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void (
      aqlQuery(q('transactions').filter({ schedule: id }).options({ splits: 'none' }).select(['id', 'date', 'amount']).orderBy({ date: 'desc' }).limit(6)) as Promise<{
        data: Payment[];
      }>
    )
      .then(({ data }) => !cancelled && setPayments(data))
      .catch(() => !cancelled && setPayments([]));
    return () => {
      cancelled = true;
    };
  }, [id, nextDate]);

  const header = <Header back="/bills" backLabel={t('Bills')} title={bill?.name ?? t('Bill')} right={bill ? <button type="button" className="s-link s-header-link" onClick={() => navigate(`/bills/${bill.id}/edit`)}>{t('Edit')}</button> : undefined} />;
  if (isLoading) return <Screen header={header}><Loading /></Screen>;
  if (!bill) return <Screen header={header}><Empty icon="calendar" title={t('This bill isn’t here any more')} /></Screen>;

  const s = bill.schedule;
  const day = (d: string) => monthUtils.format(d, d.slice(0, 4) === monthUtils.currentDay().slice(0, 4) ? 'EEE MMM d' : 'MMM d, yyyy', locale);
  const ended = bill.group === 'ended';
  const days = s.next_date ? monthUtils.differenceInCalendarDays(s.next_date, monthUtils.currentDay()) : 0;
  const repeats =
    bill.every === 'once'
      ? t('Once')
      : bill.every === 'weekly'
        ? t('Every week')
        : bill.every === 'monthly'
          ? t('Every month')
          : bill.every === 'quarterly'
            ? t('Every 3 months')
            : bill.every === 'yearly'
              ? t('Every year')
              : t('Repeats');
  const when = ended
    ? t('Ended')
    : days < 0
      ? t('{{repeats}} · was due {{day}}', { repeats, day: day(s.next_date) })
      : days === 0
        ? t('{{repeats}} · due today', { repeats })
        : t('{{repeats}} · next {{day}}, in {{count}} days', { repeats, day: day(s.next_date), count: days });

  const { low, high } = amountRange(s._amount, s._amountOp);
  const dateOp = dateCondition(s._conditions)?.op;
  const balance = bill.category ? (balances[bill.category] ?? 0) : 0;

  const act = async (work: () => Promise<unknown>, message: string | null, failed: string, after?: () => void) => {
    setBusy(true);
    try {
      await work();
      if (message) {
        haptic('confirm');
        dispatch(addNotification({ notification: { type: 'message', message } }));
      }
      after?.();
    } catch (e) {
      showError(failed, e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen header={header} testId="bill-screen">
      <div className="s-bill-hero">
        <span className="s-bill-amount">
          {bill.approx && <span className="t-dim s-label">{t('about')} </span>}
          <Money value={bill.amount} className="s-bill-hero-amount" tone={bill.outgoing ? 'text' : 'volt'} />
        </span>
        <span className={cx('s-hint', days < 0 && !ended && 't-flare')}>{when}</span>
        <ReadyPill bill={bill} />
      </div>

      {bill.outgoing && !ended && (
        <section className="s-card" data-testid="bill-money">
          <div className="s-card-head">
            <span className="s-label">{t('Money for it')}</span>
            {bill.category && (
              <span className="s-hint">
                <Money value={Math.min(balance, bill.amount)} tone="wire" /> {t('of')} <Money value={bill.amount} />
              </span>
            )}
          </div>
          {bill.category ? (
            <>
              <div className="s-bill-meter s-bill-meter-wire" aria-hidden="true">
                <span style={{ width: `${Math.max(0, Math.min(100, bill.amount ? (balance / bill.amount) * 100 : 0))}%` }} />
              </div>
              <button
                type="button"
                className="s-bill-switch"
                role="switch"
                aria-checked={!!goal.on}
                disabled={goal.on === null || busy}
                data-testid="bill-set-aside"
                onClick={() =>
                  void act(
                    () => goal.set(!goal.on),
                    goal.on ? t('Stopped setting money aside for {{name}}.', { name: bill.name }) : t('Setting money aside for {{name}} each month.', { name: bill.name }),
                    t('Couldn’t change the goal.'),
                  )
                }
              >
                <span className="s-bill-switch-text">
                  <span>{t('Set aside each month')}</span>
                  <span className="t-dim">
                    {t('A goal on {{category}} that puts enough in each month to have it all there by {{day}}.', { category: bill.categoryName ?? '', day: day(s.next_date) })}
                  </span>
                </span>
                <span className={cx('s-switch', goal.on && 's-switch-on')} aria-hidden="true">
                  <span />
                </span>
              </button>
              {goal.on && (
                <button type="button" className="s-link" style={{ alignSelf: 'flex-start' }} onClick={() => navigate('/goals')}>
                  {t('See it in Goals')}
                </button>
              )}
            </>
          ) : (
            <p className="s-hint" style={{ margin: 0 }}>
              {t('Give this bill a category to see whether its money is ready, or to set money aside for it.')}{' '}
              <button type="button" className="s-link" onClick={() => navigate(`/bills/${bill.id}/edit`)}>
                {t('Pick a category')}
              </button>
            </p>
          )}
        </section>
      )}

      <section className="s-card" data-testid="bill-matching">
        <span className="s-label">{t('How payments link')}</span>
        <p className="s-bill-sentence">
          {[
            bill.payeeName ? t('A charge from {{payee}}', { payee: bill.payeeName }) : t('A charge'),
            bill.accountName ? t('in {{account}}', { account: bill.accountName }) : null,
          ]
            .filter(Boolean)
            .join(' ')}
          {', '}
          {low === high ? (
            <>
              {t('of')} <Money value={low} />
            </>
          ) : (
            <>
              {t('between')} <Money value={low} /> {t('and')} <Money value={high} />
            </>
          )}
          {', '}
          {dateOp === 'is'
            ? t('on the day it’s due, links to this bill')
            : t('within {{count}} days of the date, links to this bill', { count: DATE_SLACK_DAYS })}
          {bill.categoryFromRule && bill.categoryName ? ` ${t('and goes to {{category}}.', { category: bill.categoryName })}` : '.'}
        </p>
        {!bill.accountName && <p className="s-hint" style={{ margin: 0 }}>{t('It has no account yet, so nothing links to it until you pick one.')}</p>}
      </section>

      <Section title={t('Paid')}>
        {payments === null ? (
          <Loading />
        ) : payments.length === 0 ? (
          <ListRow title={t('No payments linked yet')} />
        ) : (
          payments.map(p => (
            <ListRow
              key={p.id}
              icon="check"
              title={monthUtils.format(p.date, 'MMM d, yyyy', locale)}
              right={<Money value={Math.abs(p.amount)} />}
              onClick={() => navigate(`/transactions/${p.id}`)}
              chevron
              testId={`bill-payment-${p.id}`}
            />
          ))
        )}
      </Section>

      <Section>
        {!ended && days < 0 && <ListRow icon="alert" title={t('Was it paid?')} subtitle={t('Link the payment, or skip this one')} onClick={() => setLate(true)} chevron testId="bill-late" />}
        {!ended && (
          <ListRow
            icon="plus"
            title={t('Add the payment now')}
            subtitle={bill.accountName ? t('Adds it to {{account}} for today, linked to this bill.', { account: bill.accountName }) : t('Adds it for today, linked to this bill.')}
            onClick={() => void act(() => actions.post(bill), null, t('Couldn’t add the payment.'))}
            testId="bill-post"
          />
        )}
        {!ended && (
          <ListRow
            icon="redo"
            title={t('Skip the next one')}
            subtitle={t('Moves it on from {{day}}', { day: day(s.next_date) })}
            onClick={() => void act(() => actions.skip(bill), null, t('Couldn’t skip the bill.'))}
            testId="bill-skip"
          />
        )}
        <ListRow
          icon={ended ? 'repeat' : 'x'}
          title={ended ? t('Start it again') : t('End this bill')}
          subtitle={ended ? undefined : t('It moves to Ended. Its payments stay.')}
          onClick={() =>
            void act(
              () => send('schedule/update', { schedule: { id: bill.id, completed: !ended } }),
              ended ? t('Started {{name}} again.', { name: bill.name }) : t('Ended {{name}}.', { name: bill.name }),
              t('Couldn’t change the bill.'),
            )
          }
          testId="bill-end"
        />
        <ListRow icon="trash" title={t('Delete this bill')} danger onClick={() => setConfirmDelete(true)} testId="bill-delete" />
      </Section>
      <div style={{ height: 24 }} />

      {late && <LateBillSheet bill={bill} onClose={() => setLate(false)} />}
      {confirmDelete && (
        <ActionSheet
          title={t('Delete {{name}}?', { name: bill.name })}
          testId="bill-delete-confirm"
          onClose={() => setConfirmDelete(false)}
          actions={[
            { key: 'keep', label: t('Keep it'), icon: 'x', onSelect: () => setConfirmDelete(false) },
            {
              key: 'delete',
              label: t('Delete the bill'),
              icon: 'trash',
              danger: true,
              onSelect: () => {
                setConfirmDelete(false);
                void act(() => send('schedule/delete', { id: bill.id }), t('Deleted {{name}}. Its payments stay.', { name: bill.name }), t('Couldn’t delete the bill.'), () => navigate('/bills'));
              },
            },
          ]}
        />
      )}
    </Screen>
  );
}

