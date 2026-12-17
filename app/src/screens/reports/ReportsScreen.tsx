// The Reports tab: the month in four answers. For any month it says how much
// money you kept, how the plan went, what was different from a usual month
// and whether you're getting ahead. Dashboards and every one of Actual's
// reports stay below.
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { useQuery as useTanstackQuery } from '@tanstack/react-query';

import { budgetBoundsQueries } from '@actual-app/web/src/budget';
import { createAgeOfMoneySpreadsheet } from '@actual-app/web/src/components/reports/spreadsheets/age-of-money-spreadsheet';
import { createSpreadsheet as netWorthSpreadsheet } from '@actual-app/web/src/components/reports/spreadsheets/net-worth-spreadsheet';
import { useReport } from '@actual-app/web/src/components/reports/useReport';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useDashboardPages } from '@actual-app/web/src/hooks/useDashboardPages';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { AskButton } from '../../assistant/AskSheet';
import {
  MIN_HISTORY,
  UNCATEGORIZED,
  changes,
  dayCutoff,
  firstMonth,
  keptReport,
  planRows,
  planSummary,
  usualMonths,
} from '../../reports/monthReport';
import type { Change, PlanNumbers, PlanRow, ReportKind, ReportTx } from '../../reports/monthReport';
import { useMonthKinds, useReportTransactions } from '../../reports/useMonthReport';
import { Header, IconButton, Label, ListRow, Loading, Money, Screen, Section } from '../../ui/kit';
import { useSyncNow } from '../../ui/useSyncNow';
import type { BudgetType } from '../budget/useBudgetMenus';

const PLAN_ROWS = 3;

export function ReportsScreen() {
  const { t } = useTranslation();
  const syncNow = useSyncNow();
  const navigate = useNavigate();
  const locale = useLocale();
  const [params, setParams] = useSearchParams();
  const current = monthUtils.currentMonth();
  const { data: bounds } = useTanstackQuery(budgetBoundsQueries.bounds());
  const asked = params.get('month');
  const month = asked && /^\d{4}-\d{2}$/.test(asked) && asked <= current ? asked : current;
  const setMonth = (m: string) => setParams(m === current ? {} : { month: m }, { replace: true });
  const canPrev = !bounds || month > bounds.start;
  const canNext = month < current;
  const { data: dashboards = [] } = useDashboardPages();

  const reports: Array<{ key: string; title: string; subtitle: string; to: string; icon: Parameters<typeof ListRow>[0]['icon'] }> = [
    { key: 'net-worth', title: t('Net worth'), subtitle: t('Assets and debts over time'), to: '/reports/net-worth', icon: 'arrowUp' },
    { key: 'cash-flow', title: t('Cash flow'), subtitle: t('Money in and out'), to: '/reports/cash-flow', icon: 'transfer' },
    { key: 'spending', title: t('Spending'), subtitle: t('This month against last month'), to: '/reports/spending', icon: 'reports' },
    { key: 'summary', title: t('Summary'), subtitle: t('One number for any filter'), to: '/reports/summary', icon: 'info' },
    { key: 'calendar', title: t('Calendar'), subtitle: t('Daily income and spending'), to: '/reports/calendar', icon: 'calendar' },
    { key: 'age', title: t('Age of money'), subtitle: t('How long money sits before you spend it'), to: '/reports/age-of-money', icon: 'repeat' },
    { key: 'crossover', title: t('Crossover point'), subtitle: t('When investments cover spending'), to: '/reports/crossover', icon: 'arrowDown' },
    { key: 'formula', title: t('Formula'), subtitle: t('A number from your own formula'), to: '/reports/formula', icon: 'edit' },
    { key: 'custom', title: t('Custom report'), subtitle: t('Build a table or chart'), to: '/reports/custom', icon: 'sliders' },
  ];

  const cutoff = dayCutoff(month, monthUtils.currentDay());
  const days = monthUtils.getDay(monthUtils.lastDayOfMonth(month));

  return (
    <Screen onRefresh={syncNow} testId="reports" header={<Header title={t('Reports')} right={<AskButton screen={{ kind: 'general' }} />} />}>
      <div className="s-report-month">
        <IconButton icon="chevronLeft" label={t('Previous month')} disabled={!canPrev} onClick={() => setMonth(monthUtils.subMonths(month, 1))} />
        <div className="s-report-month-text">
          <span className="s-report-month-name" data-testid="report-month">
            {monthUtils.format(month, 'MMMM yyyy', locale)}
          </span>
          <span className="t-dim">{cutoff == null ? t('Finished') : t('So far · day {{day}} of {{days}}', { day: cutoff, days })}</span>
        </div>
        <IconButton icon="chevronRight" label={t('Next month')} disabled={!canNext} onClick={() => setMonth(monthUtils.addMonths(month, 1))} />
      </div>
      <MonthCards key={month} month={month} cutoff={cutoff} days={days} />

      {dashboards.length > 0 && (
        <Section
          title={t('Dashboards')}
          right={
            <button type="button" className="s-btn-ghost" style={{ background: 'none', border: 0, color: 'var(--link)', fontSize: 13 }} onClick={() => navigate('/dashboards')} data-testid="edit-dashboards">
              {t('Edit')}
            </button>
          }
        >
          {dashboards.map(page => (
            <ListRow key={page.id} icon="dashboard" title={page.name} onClick={() => navigate(`/reports/${page.id}`)} chevron />
          ))}
        </Section>
      )}
      <Section title={t('All reports')}>
        {reports.map(r => (
          <ListRow key={r.key} icon={r.icon} title={r.title} subtitle={r.subtitle} onClick={() => navigate(r.to)} chevron testId={`report-${r.key}`} />
        ))}
      </Section>
    </Screen>
  );
}

/** Category names, income ids and expense ids in budget order. */
export function useCategoryInfo() {
  const { t } = useTranslation();
  const { data: { list = [] } = { list: [] } } = useCategories();
  return useMemo(() => {
    const names = new Map<string, string>(list.map(c => [c.id, c.name]));
    names.set(UNCATEGORIZED, t('Uncategorized'));
    const incomeIds = new Set(list.filter(c => c.is_income).map(c => c.id));
    const expenseIds = list.filter(c => !c.is_income).map(c => c.id);
    return { names, incomeIds, expenseIds, ready: list.length > 0 };
  }, [list, t]);
}

export function useBudgetType(): BudgetType {
  const [pref] = useSyncedPref('budgetType');
  return pref === 'tracking' ? 'tracking' : 'envelope';
}

function MonthCards({ month, cutoff, days }: { month: string; cutoff: number | null; days: number }) {
  const { txs } = useReportTransactions(month);
  const info = useCategoryInfo();
  if (!txs || !info.ready) {
    return (
      <section className="s-card">
        <Loading />
      </section>
    );
  }
  return <MonthCardsReady txs={txs} info={info} month={month} cutoff={cutoff} days={days} />;
}

function MonthCardsReady({
  txs,
  info,
  month,
  cutoff,
  days,
}: {
  txs: readonly ReportTx[];
  info: ReturnType<typeof useCategoryInfo>;
  month: string;
  cutoff: number | null;
  days: number;
}) {
  const budgetType = useBudgetType();
  const plan = useMonthKinds(budgetType, month, txs, info.incomeIds, info.expenseIds);
  const usual = usualMonths(month, firstMonth(txs));
  // Left out categories never count as different from usual. While a month
  // runs, a bill paid a few days early isn't news either, so bills wait until it ends.
  const skip = useMemo(() => {
    const out = new Set<string>();
    for (const [id, kind] of plan?.kinds ?? []) if (kind === 'out' || (kind === 'bill' && cutoff != null)) out.add(id);
    return out;
  }, [plan, cutoff]);
  return (
    <>
      <KeptCard txs={txs} incomeIds={info.incomeIds} month={month} usual={usual} cutoff={cutoff} />
      {plan ? (
        <PlanCard month={month} numbers={plan.numbers} kinds={plan.kinds} cutoff={cutoff} days={days} names={info.names} expenseIds={info.expenseIds} />
      ) : (
        <section className="s-card" data-testid="report-plan-card">
          <Loading />
        </section>
      )}
      <UsualCard txs={txs} incomeIds={info.incomeIds} month={month} usual={usual} skip={plan ? skip : undefined} cutoff={cutoff} names={info.names} />
      <AheadCard month={month} />
    </>
  );
}

function Card({ title, right, children, testId }: { title: string; right?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="s-card" data-testid={testId}>
      <div className="s-card-head">
        <Label>{title}</Label>
        {right}
      </div>
      {children}
    </section>
  );
}

const pct = (r: number) => `${Math.round(r * 100)}%`;

function KeptCard({ txs, incomeIds, month, usual, cutoff }: { txs: readonly ReportTx[]; incomeIds: ReadonlySet<string>; month: string; usual: string[]; cutoff: number | null }) {
  const { t } = useTranslation();
  const k = keptReport(txs, incomeIds, month, usual);
  const live = cutoff != null;
  const total = Math.max(k.income, k.spending, 1);
  let headline: ReactNode;
  if (k.income === 0 && k.spending === 0) {
    headline = live ? t('Nothing has come in or gone out yet') : t('Nothing came in or went out');
  } else if (k.kept >= 0) {
    headline = (
      <>
        {live ? t("You've kept") : t('You kept')} <Money value={k.kept} tone="volt" testId="report-kept" />
        {k.rate != null && (live ? ` ${t('so far, {{pct}} of what came in', { pct: pct(k.rate) })}` : `${t(', {{pct}} of what came in', { pct: pct(k.rate) })}`)}
      </>
    );
  } else {
    headline = (
      <>
        {live ? t("So far you've spent") : t('You spent')} <Money value={-k.kept} tone="flare" testId="report-kept" /> {t('more than came in')}
      </>
    );
  }
  const usualLine =
    k.usualRate != null
      ? t('In a usual month you keep {{pct}}.', { pct: pct(k.usualRate) })
      : usual.length === 0
        ? t('A usual month shows up here once you have a few months of history.')
        : null;
  return (
    <Card title={t('Money in and out')} testId="report-kept-card">
      <p className="s-report-headline">{headline}</p>
      <div className="s-inout">
        <div className="s-inout-row">
          <span>{t('In')}</span>
          <div className="s-inout-track">
            <i style={{ width: `${(k.income / total) * 100}%`, background: 'var(--volt)' }} />
          </div>
          <Money value={k.income} testId="report-in" />
        </div>
        <div className="s-inout-row">
          <span>{t('Out')}</span>
          <div className="s-inout-track">
            <i style={{ width: `${(Math.max(0, k.spending) / total) * 100}%`, background: 'var(--wire)' }} />
          </div>
          <Money value={k.spending} testId="report-out" />
        </div>
      </div>
      {usualLine && <p className="s-report-sub">{usualLine}</p>}
    </Card>
  );
}

function PlanCard({
  month,
  numbers,
  kinds,
  cutoff,
  days,
  names,
  expenseIds,
}: {
  month: string;
  numbers: ReadonlyMap<string, PlanNumbers>;
  kinds: ReadonlyMap<string, ReportKind>;
  cutoff: number | null;
  days: number;
  names: Map<string, string>;
  expenseIds: string[];
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const live = cutoff != null;
  const elapsed = live ? cutoff / days : null;
  // Days left counts today, so on the last day the money is for today.
  const daysLeft = live ? days - cutoff + 1 : 0;
  const plan = planSummary(expenseIds, numbers, kinds, elapsed);
  const all = planRows(
    expenseIds.filter(id => kinds.get(id) !== 'out'),
    numbers,
  );
  const rows = plan.everyday;
  const over = rows.filter(r => r.over).length;

  let headline: ReactNode;
  if (rows.length === 0) {
    headline = t('No everyday spending planned this month');
  } else if (live) {
    headline =
      plan.left > 0 ? (
        <>
          <Money value={plan.left} tone="volt" testId="report-plan-left" /> {t('left to spend, about')} <Money value={Math.floor(plan.left / daysLeft)} />{' '}
          {daysLeft === 1 ? t('for today') : t('a day for {{count}} days', { count: daysLeft })}
        </>
      ) : (
        t('Everyday spending has used its whole plan')
      );
  } else {
    headline = t('You stayed within plan in {{within}} of {{total}} categories', { within: all.length - all.filter(r => r.over).length, total: all.length });
  }

  const usedShare = plan.available > 0 ? Math.min(1, plan.spent / plan.available) : 0;
  const paceLine = live
    ? t('{{spent}} of the everyday plan spent, with {{gone}} of the month gone.', { spent: pctOf(plan.spent, plan.available), gone: pct(elapsed ?? 0) })
    : null;
  const billCount = plan.bills.paid + plan.bills.toCome;
  const billsLine: ReactNode =
    billCount === 0 ? null : live && plan.bills.toCome > 0 ? (
      <>
        {t('Bills: {{paid}} paid, {{count}} still to come,', { paid: plan.bills.paid, count: plan.bills.toCome })} <Money value={plan.bills.toComeAmount} />.
      </>
    ) : live ? (
      plan.bills.paid === 1 ? t('Bills: the 1 bill is paid.') : t('Bills: all {{count}} paid.', { count: plan.bills.paid })
    ) : (
      t('Bills: {{count}} paid.', { count: plan.bills.paid })
    );
  const outNames = plan.leftOut.map(id => names.get(id) ?? '').filter(Boolean);
  const leftOutLine =
    outNames.length === 1
      ? t('Left out: {{name}}.', { name: outNames[0] })
      : outNames.length === 2
        ? t('Left out: {{a}} and {{b}}.', { a: outNames[0], b: outNames[1] })
        : t('Left out: {{a}}, {{b}} and {{count}} more.', { a: outNames[0], b: outNames[1], count: outNames.length - 2 });
  const shown = open ? rows : rows.slice(0, Math.max(PLAN_ROWS, over));
  const more = rows.length - shown.length;
  return (
    <Card
      title={t('Against your plan')}
      testId="report-plan-card"
      right={
        more > 0 ? (
          <button type="button" className="s-report-link" onClick={() => setOpen(true)} data-testid="report-plan-more">
            {t('{{count}} more', { count: more })}
          </button>
        ) : null
      }
    >
      <p className="s-report-headline" data-testid="report-plan">
        {headline}
      </p>
      {live && rows.length > 0 && (
        <div className="s-pace">
          <span className="s-plan-track s-pace-track">
            <i className={usedShare > (elapsed ?? 0) + 0.05 ? 's-plan-over' : 's-plan-ok'} style={{ width: `${usedShare * 100}%` }} />
            <b style={{ left: `${(elapsed ?? 0) * 100}%` }} aria-hidden="true" />
          </span>
          {paceLine && <span className="s-report-sub">{paceLine}</span>}
        </div>
      )}
      {!live && rows.length > 0 && (
        <p className="s-report-sub">
          {plan.left > 0 ? (
            <>
              <Money value={plan.left} /> {t('was left over in everyday spending.')}
            </>
          ) : (
            t('Everyday spending used its whole plan.')
          )}
        </p>
      )}
      {shown.length > 0 && (
        <div>
          {shown.map(r => (
            <PlanLine key={r.id} row={r} name={names.get(r.id) ?? ''} elapsed={elapsed} daysLeft={daysLeft} onOpen={() => navigate(`/reports/category/${r.id}?month=${month}`)} />
          ))}
        </div>
      )}
      <div className="s-bills-line">
        {billsLine && (
          <p className="s-report-sub" data-testid="report-plan-bills">
            {billsLine}
          </p>
        )}
        <p className="s-report-sub">
          {plan.leftOut.length > 0 && <span data-testid="report-plan-out">{leftOutLine} </span>}
          <button type="button" className="s-report-link" onClick={() => navigate('/reports/categories')} data-testid="report-plan-choose">
            {t('Choose categories')}
          </button>
        </p>
      </div>
    </Card>
  );
}

const pctOf = (a: number, b: number) => (b > 0 ? pct(a / b) : '0%');

function PlanLine({ row, name, elapsed, daysLeft, onOpen }: { row: PlanRow; name: string; elapsed: number | null; daysLeft: number; onOpen: () => void }) {
  const { t } = useTranslation();
  const used = Math.min(1, row.used ?? (row.spent > 0 ? 1 : 0));
  const fast = elapsed != null && !row.over && used > elapsed + 0.1;
  let note: ReactNode;
  if (row.over) {
    note = (
      <>
        <Money value={-row.balance} tone="flare" /> {t('over plan')}
      </>
    );
  } else if (elapsed != null && row.balance > 0) {
    note = (
      <>
        {fast ? `${t('Faster than the month.')} ` : ''}
        <Money value={row.balance} /> {t('left, about')} <Money value={Math.floor(row.balance / daysLeft)} /> {daysLeft === 1 ? t('for today') : t('a day')}
      </>
    );
  } else {
    note = (
      <>
        <Money value={row.balance} /> {t('left')}
      </>
    );
  }
  return (
    <button type="button" className="s-plan-line" onClick={onOpen} data-testid={`report-plan-${row.id}`}>
      <span className="s-plan-line-top">
        <span className="s-plan-line-name">{name}</span>
        <span className="s-plan-line-amt">
          <Money value={row.spent} /> <span className="t-dim">/</span> <Money value={row.budgeted} tone="dim" />
        </span>
      </span>
      <span className="s-plan-track">
        <i className={row.over || fast ? 's-plan-over' : 's-plan-ok'} style={{ width: `${used * 100}%` }} />
        {elapsed != null && <b style={{ left: `${elapsed * 100}%` }} aria-hidden="true" />}
      </span>
      <span className={row.over ? 's-plan-line-note t-flare' : 's-plan-line-note'}>{note}</span>
    </button>
  );
}

function UsualCard({
  txs,
  incomeIds,
  month,
  usual,
  skip,
  cutoff,
  names,
}: {
  txs: readonly ReportTx[];
  incomeIds: ReadonlySet<string>;
  month: string;
  usual: string[];
  skip: ReadonlySet<string> | undefined;
  cutoff: number | null;
  names: Map<string, string>;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const navigate = useNavigate();
  const list = changes(txs, incomeIds, month, usual, cutoff, 3, skip);
  const name = (c: Change) => names.get(c.category) ?? '';
  let headline: string;
  if (usual.length < MIN_HISTORY) {
    headline = t('There isn’t enough history yet to know a usual month.');
  } else if (list.length === 0) {
    headline = cutoff == null ? t('Spending was close to a usual {{month}}', { month: monthUtils.format(month, 'MMMM', locale) }) : t('Spending is close to usual so far');
  } else {
    const join = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${t('and')} ${xs[xs.length - 1]}`);
    const up = list.filter(c => c.delta > 0).map(name);
    const down = list.filter(c => c.delta < 0).map(name);
    const parts = [
      up.length ? (up.length === 1 ? t('{{names}} is up', { names: join(up) }) : t('{{names}} are up', { names: join(up) })) : '',
      down.length ? (down.length === 1 ? t('{{names}} is down', { names: join(down) }) : t('{{names}} are down', { names: join(down) })) : '',
    ].filter(Boolean);
    headline = parts.join(', ');
  }
  const max = Math.max(1, ...list.map(c => Math.abs(c.delta)));
  return (
    <Card title={t('Different from usual')} testId="report-usual-card">
      <p className="s-report-headline" data-testid="report-usual">
        {headline}
      </p>
      {list.length > 0 && (
        <div>
          {list.map(c => (
            <button
              key={c.category}
              type="button"
              className="s-plan-line"
              onClick={() => navigate(`/reports/category/${c.category}?month=${month}`)}
              data-testid={`report-usual-${c.category}`}
            >
              <span className="s-plan-line-top">
                <span className="s-plan-line-name">{name(c)}</span>
                <Money value={c.delta} sign tone={c.delta > 0 ? 'flare' : 'volt'} />
              </span>
              <span className="s-plan-track">
                <i className={c.delta > 0 ? 's-plan-over' : 's-plan-ok'} style={{ width: `${(Math.abs(c.delta) / max) * 100}%` }} />
              </span>
              <span className="s-plan-line-note">
                {c.wholeMonth ? t('Usual month is') : t('Usual by day {{day}} is', { day: cutoff })} <Money value={c.usual} />
              </span>
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

function AheadCard({ month }: { month: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale();
  const format = useFormat();
  const { data: accounts = [] } = useAccounts();
  const start = monthUtils.subMonths(month, 5);
  const nwParams = useMemo(
    () => netWorthSpreadsheet(start, month, accounts, [], 'and', locale, 'Monthly', '0', format),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [start, month, accounts, locale],
  );
  const nw = useReport('signal_month_net_worth', nwParams) as { netWorth: number; graphData: { data: Array<{ y: number }> } } | null;
  const ageParams = useMemo(() => createAgeOfMoneySpreadsheet({ start, end: month, granularity: 'monthly' }), [start, month]);
  const age = useReport('signal_month_age', ageParams) as {
    currentAge: number | null;
    graphData: Array<{ ageOfMoney: number }>;
    insufficientData: boolean;
  } | null;
  const points = nw?.graphData.data.map(p => p.y) ?? [];
  const change = points.length >= 2 ? points[points.length - 1] - points[points.length - 2] : null;
  const ages = age?.graphData.map(p => p.ageOfMoney) ?? [];
  const ageChange = ages.length >= 2 ? Math.round(ages[ages.length - 1] - ages[ages.length - 2]) : null;
  const name = monthUtils.format(month, 'MMMM', locale);
  return (
    <Card title={t('Getting ahead')} testId="report-ahead-card">
      <div className="s-ahead">
        <button type="button" className="s-ahead-cell" onClick={() => navigate('/reports/net-worth')} data-testid="report-ahead-net-worth">
          <Label>{t('Net worth')}</Label>
          {!nw ? (
            <Loading />
          ) : (
            <>
              <Money value={nw.netWorth} className="s-ahead-big" tone={nw.netWorth < 0 ? 'flare' : 'text'} testId="report-net-worth" />
              {change != null && (
                <span className={change >= 0 ? 't-volt s-ahead-note' : 't-flare s-ahead-note'}>
                  {change >= 0 ? '▲' : '▼'} <Money value={Math.abs(change)} /> {t('in {{month}}', { month: name })}
                </span>
              )}
              <Spark values={points} color="var(--volt)" />
            </>
          )}
        </button>
        <button type="button" className="s-ahead-cell" onClick={() => navigate('/reports/age-of-money')} data-testid="report-ahead-age">
          <Label>{t('Age of money')}</Label>
          {!age ? (
            <Loading />
          ) : age.currentAge == null || age.insufficientData ? (
            <span className="t-dim s-ahead-note">{t('Not enough income history yet.')}</span>
          ) : (
            <>
              <span className="s-money s-ahead-big">{t('{{days}} days', { days: Math.round(age.currentAge) })}</span>
              {ageChange != null && (
                <span className={ageChange > 0 ? 't-volt s-ahead-note' : ageChange < 0 ? 't-flare s-ahead-note' : 't-dim s-ahead-note'}>
                  {ageChange > 0 ? '▲' : ageChange < 0 ? '▼' : '–'} {Math.abs(ageChange) === 1 ? t('1 day') : t('{{count}} days', { count: Math.abs(ageChange) })}
                </span>
              )}
              <Spark values={ages} color="var(--wire)" />
            </>
          )}
        </button>
      </div>
    </Card>
  );
}

export function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const w = 130;
  const h = 28;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} aria-hidden="true" preserveAspectRatio="none">
      <path d={d} fill="none" style={{ stroke: color }} strokeWidth="1.8" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
