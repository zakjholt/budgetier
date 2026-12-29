// Bills: every bill once, soonest first, grouped by week, with whether each
// one's money is ready. Late bills open a sheet that asks whether they were
// paid. Ended bills fold into one row at the bottom, so this is the only list
// of schedules (Actual's All schedules page opens here too).
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';

import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';

import { AskButton } from '../../assistant/AskSheet';
import { Empty, Header, IconButton, ListRow, Loading, Money, Screen, Section, cx } from '../../ui/kit';

import { SOON_DAYS, groupFor, type GroupKey } from './bills';
import { FoundBills } from './FoundBills';
import { LateBillSheet } from './LateBillSheet';
import { useBills, useLateBills, type Bill } from './useBills';

export { groupFor, useLateBills };

/** The next unpaid bill, for More's Bills row: its name, day and whether it's late. */
export function useNextBill() {
  const { t } = useTranslation();
  const locale = useLocale();
  const { bills, isLoading } = useBills();
  const today = monthUtils.currentDay();
  return useMemo(() => {
    if (isLoading) return null;
    const open = bills
      .filter(b => b.group !== 'ended' && b.status !== 'paid')
      .sort((a, b) => (a.schedule.next_date < b.schedule.next_date ? -1 : 1));
    const late = open.filter(b => b.group === 'late');
    if (late.length === 1) {
      const days = monthUtils.differenceInCalendarDays(today, late[0].schedule.next_date);
      return days === 1 ? t('{{name}}, 1 day late', { name: late[0].name }) : t('{{name}}, {{count}} days late', { name: late[0].name, count: days });
    }
    if (late.length > 1) return t('{{name}} and {{count}} more are late', { name: late[0].name, count: late.length - 1 });
    const next = open[0];
    if (!next) return null;
    return t('Next: {{name}}, {{day}}', { name: next.name, day: monthUtils.format(next.schedule.next_date, 'EEE MMM d', locale) });
  }, [isLoading, bills, today, locale, t]);
}

export function ReadyPill({ bill }: { bill: Bill }) {
  const { t } = useTranslation();
  if (bill.group === 'ended') return null;
  if (bill.status === 'paid') return <span className="s-bill-pill s-bill-pill-volt">{t('Paid')}</span>;
  if (bill.group === 'late') return <span className="s-bill-pill s-bill-pill-flare">{t('Paid?')}</span>;
  const r = bill.ready;
  if (!r) return null;
  if (r.kind === 'ready') return <span className="s-bill-pill s-bill-pill-volt">{t('Ready')}</span>;
  if (r.kind === 'short')
    return (
      <span className="s-bill-pill s-bill-pill-flare">
        {t('Short')} <Money value={r.amount} />
      </span>
    );
  return (
    <span className="s-bill-pill s-bill-pill-wire">
      <Money value={r.amount} /> {t('saved')}
    </span>
  );
}

function BillRow({ bill, onOpen }: { bill: Bill; onOpen: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const today = monthUtils.currentDay();
  const next = bill.schedule.next_date;
  const late = bill.group === 'late' && bill.status !== 'paid';
  const days = next ? monthUtils.differenceInCalendarDays(today, next) : 0;
  const when =
    !next || bill.group === 'ended'
      ? t('Ended')
      : late
        ? days === 1
          ? t('Due {{day}} · 1 day late', { day: monthUtils.format(next, 'EEE MMM d', locale) })
          : t('Due {{day}} · {{count}} days late', { day: monthUtils.format(next, 'EEE MMM d', locale), count: days })
        : monthUtils.format(next, next.slice(0, 4) === today.slice(0, 4) ? 'EEE MMM d' : 'MMM d, yyyy', locale);
  const where =
    bill.every === 'once'
      ? bill.accountName
        ? t('once, {{account}}', { account: bill.accountName })
        : t('once, no account yet')
      : bill.every === 'yearly'
        ? t('every year')
        : bill.every === 'quarterly'
          ? t('every 3 months')
          : (bill.accountName ?? t('no account yet'));
  return (
    <button type="button" className="s-listrow s-bill-row" onClick={onOpen} data-testid={`bill-${bill.id}`}>
      <span className="s-listrow-text">
        <span className="s-listrow-title">{bill.name}</span>
        <span className={cx('s-listrow-sub', late && 't-flare')}>{[when, late ? null : where].filter(Boolean).join(' · ')}</span>
      </span>
      <span className="s-bill-side">
        <span className="s-bill-amount">
          {bill.approx && <span className="t-dim s-label">{t('about')} </span>}
          <Money value={bill.amount} tone={late ? 'flare' : bill.outgoing ? 'text' : 'volt'} />
        </span>
        <ReadyPill bill={bill} />
      </span>
    </button>
  );
}

export function BillsScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { bills, isLoading } = useBills();
  const [, setBudgetMonth] = useLocalPref('budget.startMonth');
  const [lateId, setLateId] = useState<string | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const today = monthUtils.currentDay();
  const late = bills.find(b => b.id === lateId) ?? null;

  const groups = useMemo(() => {
    const out: Record<GroupKey, Bill[]> = { late: [], week: [], next: [], later: [] };
    for (const b of bills) if (b.group !== 'ended') out[b.group].push(b);
    for (const list of Object.values(out)) list.sort((a, b) => (a.schedule.next_date < b.schedule.next_date ? -1 : 1));
    return out;
  }, [bills]);
  const ended = useMemo(() => bills.filter(b => b.group === 'ended').sort((a, b) => a.name.localeCompare(b.name)), [bills]);

  // The 30-day card: what's due, how much of it is ready, and the first shortfall.
  const soon = useMemo(() => {
    const due = bills.filter(
      b => b.group !== 'ended' && b.outgoing && b.status !== 'paid' && monthUtils.differenceInCalendarDays(b.schedule.next_date, today) < SOON_DAYS,
    );
    const total = due.reduce((s, b) => s + b.amount, 0);
    const known = due.filter(b => b.ready);
    const short = known.find(b => b.ready?.kind === 'short');
    const ready = known.reduce((s, b) => s + (b.ready?.kind === 'short' ? b.amount - b.ready.amount : b.amount), 0);
    return { total, ready, known: known.length, short, count: due.length };
  }, [bills, today]);

  const titles: Record<GroupKey, string> = { late: t('Late'), week: t('This week'), next: t('Next week'), later: t('Later') };
  // Fix opens the budget on the month whose money pays the short bill.
  const fix = (b: Bill) => {
    setBudgetMonth(b.month);
    navigate('/budget');
  };
  const open = (b: Bill) => (b.group === 'late' && b.status !== 'paid' ? setLateId(b.id) : navigate(`/bills/${b.id}`));

  const header = (
    <Header
      back="/more"
      backLabel={t('More')}
      title={t('Bills')}
      right={
        <>
          <AskButton screen={{ kind: 'bills' }} />
          <IconButton icon="plus" label={t('Add a bill')} onClick={() => navigate('/bills/new')} />
        </>
      }
    />
  );
  if (isLoading) return <Screen header={header}><Loading /></Screen>;

  const any = bills.some(b => b.group !== 'ended');
  const short = soon.short?.ready?.kind === 'short' ? soon.short.ready.amount : 0;
  return (
    <Screen header={header} testId="bills-screen">
      <FoundBills version={bills.length} />
      {!any && (
        <Empty icon="calendar" title={t('No bills yet')}>
          <span>{t('Open a charge that repeats, like rent or a subscription, and tap Repeat this. Or tap + to add one.')}</span>
        </Empty>
      )}
      {soon.count > 0 && (
        <section className="s-card" data-testid="bills-soon">
          <div className="s-card-head">
            <span className="s-bill-soon">
              <span className="s-label">{t('Due in the next 30 days')}</span>
              <Money value={soon.total} className="s-bill-soon-total" />
            </span>
            {soon.known > 0 && (
              <span className="s-hint">
                <Money value={soon.ready} tone="volt" /> {t('ready')}
              </span>
            )}
          </div>
          {soon.known > 0 && (
            <div className="s-bill-meter" aria-hidden="true">
              <span style={{ width: `${Math.min(100, soon.total ? (soon.ready / soon.total) * 100 : 0)}%` }} />
            </div>
          )}
          {soon.short && short > 0 && (
            <div className="s-row">
              <span className="s-hint s-spacer">
                {t('{{category}} is short for {{name}} by', { category: soon.short.categoryName ?? '', name: soon.short.name })} <Money value={short} tone="flare" />
              </span>
              <button type="button" className="s-link" onClick={() => fix(soon.short!)} data-testid="bills-fix">
                {t('Fix')}
              </button>
            </div>
          )}
        </section>
      )}
      {(Object.keys(groups) as GroupKey[]).map(key => {
        const list = groups[key];
        if (!list.length) return null;
        const total = list.reduce((sum, b) => sum + (b.outgoing && b.status !== 'paid' ? b.amount : 0), 0);
        return (
          <Section key={key} title={titles[key]} right={<Money value={total} tone="dim" />}>
            {list.map(b => (
              <BillRow key={b.id} bill={b} onOpen={() => open(b)} />
            ))}
          </Section>
        );
      })}
      {ended.length > 0 && (
        <Section>
          <ListRow
            icon="history"
            title={t('Ended')}
            subtitle={showEnded ? undefined : ended.slice(0, 3).map(b => b.name).join(', ')}
            right={<span className="t-dim s-money">{ended.length}</span>}
            onClick={() => setShowEnded(v => !v)}
            testId="bills-ended"
          />
          {showEnded && ended.map(b => <BillRow key={b.id} bill={b} onOpen={() => navigate(`/bills/${b.id}`)} />)}
        </Section>
      )}
      {late && <LateBillSheet bill={late} onClose={() => setLateId(null)} />}
    </Screen>
  );
}
