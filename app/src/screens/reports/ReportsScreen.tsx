// The Reports tab: a Signal overview (net worth, cash flow, age of money,
// average spending) computed with Actual's own report spreadsheets, plus
// links into every full report and the user's dashboards.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';

import { createAgeOfMoneySpreadsheet } from '@actual-app/web/src/components/reports/spreadsheets/age-of-money-spreadsheet';
import { cashFlowByDate } from '@actual-app/web/src/components/reports/spreadsheets/cash-flow-spreadsheet';
import { createSpreadsheet as netWorthSpreadsheet } from '@actual-app/web/src/components/reports/spreadsheets/net-worth-spreadsheet';
import { useReport } from '@actual-app/web/src/components/reports/useReport';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useDashboardPages } from '@actual-app/web/src/hooks/useDashboardPages';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';

import { AskButton } from '../../assistant/AskSheet';
import { Header, Label, ListRow, Loading, Money, Screen, Section, Segmented } from '../../ui/kit';
import { useSyncNow } from '../../ui/useSyncNow';

type Range = '3' | '6' | '12';

export function ReportsScreen() {
  const { t } = useTranslation();
  const syncNow = useSyncNow();
  const navigate = useNavigate();
  const [range, setRange] = useState<Range>('6');
  const [latest, setLatest] = useState<string | null>(null);
  useEffect(() => {
    void send('get-latest-transaction').then(tx => setLatest((tx as { date?: string } | null)?.date ?? monthUtils.currentDay()));
  }, []);
  const end = monthUtils.currentMonth();
  const start = monthUtils.subMonths(end, Number(range) - 1);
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

  return (
    <Screen onRefresh={syncNow} testId="reports" header={<Header title={t('Reports')} right={<AskButton screen={{ kind: 'general' }} />} />}>
      <div style={{ padding: '8px 16px 0' }}>
        <Segmented<Range>
          label={t('Range')}
          value={range}
          onChange={setRange}
          options={[
            { value: '3', label: t('3 mo') },
            { value: '6', label: t('6 mo') },
            { value: '12', label: t('1 yr') },
          ]}
        />
      </div>
      <NetWorthCard start={start} end={end} onOpen={() => navigate('/reports/net-worth')} />
      <CashFlowCard start={start} end={end} months={Number(range)} onOpen={() => navigate('/reports/cash-flow')} />
      {latest && <AgeOfMoneyCard start={start} end={end} onOpen={() => navigate('/reports/age-of-money')} />}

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

function Card({ title, right, children, onOpen, testId }: { title: string; right?: React.ReactNode; children: React.ReactNode; onOpen?: () => void; testId?: string }) {
  return (
    <section className="s-card" data-testid={testId}>
      <button type="button" className="s-card-head" onClick={onOpen}>
        <Label>{title}</Label>
        {right}
      </button>
      {children}
    </section>
  );
}

function NetWorthCard({ start, end, onOpen }: { start: string; end: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const format = useFormat();
  const { data: accounts = [] } = useAccounts();
  const params = useMemo(
    () => netWorthSpreadsheet(start, end, accounts, [], 'and', locale, 'Monthly', '0', format),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [start, end, accounts, locale],
  );
  const data = useReport('signal_net_worth', params) as {
    netWorth: number;
    totalChange: number;
    graphData: { data: Array<{ x: string; y: number }> };
  } | null;
  const points = data?.graphData.data ?? [];
  const first = points[0]?.y ?? 0;
  const pct = first !== 0 && data ? (data.totalChange / Math.abs(first)) * 100 : null;
  return (
    <Card
      title={t('Net worth')}
      onOpen={onOpen}
      testId="net-worth-card"
      right={
        data ? (
          <span className={data.totalChange >= 0 ? 't-volt' : 't-flare'} style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
            {data.totalChange >= 0 ? '▲' : '▼'} {pct == null ? '' : `${Math.abs(pct).toFixed(1)}%`}
          </span>
        ) : null
      }
    >
      {!data ? (
        <Loading />
      ) : (
        <>
          <Money value={data.netWorth} className="s-big" tone={data.netWorth < 0 ? 'flare' : 'text'} testId="report-net-worth" />
          <AreaChart values={points.map(p => p.y)} labels={points.map(p => p.x)} />
        </>
      )}
    </Card>
  );
}

function CashFlowCard({ start, end, months, onOpen }: { start: string; end: string; months: number; onOpen: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const format = useFormat();
  const params = useMemo(() => cashFlowByDate(start, end, true, [], 'and', locale, format), [start, end, locale]);
  const data = useReport('signal_cash_flow', params) as {
    graphData: { income: Array<{ x: Date | string; y: number }>; expenses: Array<{ x: Date | string; y: number }> };
    totalIncome: number;
    totalExpenses: number;
  } | null;
  if (!data) {
    return (
      <Card title={t('Cash flow')} onOpen={onOpen}>
        <Loading />
      </Card>
    );
  }
  const income = data.graphData.income.map(p => p.y);
  const expenses = data.graphData.expenses.map(p => Math.abs(p.y));
  const labels = data.graphData.income.map(p => monthUtils.format(p.x as string, 'MMM', locale));
  const net = data.totalIncome + data.totalExpenses;
  return (
    <>
      <Card title={t('Cash flow')} onOpen={onOpen} testId="cash-flow-card" right={<Money value={net} sign tone={net >= 0 ? 'volt' : 'flare'} />}>
        <BarChart a={income} b={expenses} labels={labels} />
        <div className="s-legend">
          <span><i style={{ background: 'var(--volt)' }} /> {t('Income')} <Money value={data.totalIncome} /></span>
          <span><i style={{ background: 'var(--wire)' }} /> {t('Spending')} <Money value={Math.abs(data.totalExpenses)} /></span>
        </div>
      </Card>
      <div className="s-tiles">
        <div className="s-tile" data-testid="avg-spend">
          <Label>{t('Avg spend / mo')}</Label>
          <Money value={Math.round(Math.abs(data.totalExpenses) / Math.max(1, months))} />
        </div>
        <div className="s-tile">
          <Label>{t('Avg income / mo')}</Label>
          <Money value={Math.round(data.totalIncome / Math.max(1, months))} tone="volt" />
        </div>
      </div>
    </>
  );
}

function AgeOfMoneyCard({ start, end, onOpen }: { start: string; end: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const params = useMemo(() => createAgeOfMoneySpreadsheet({ start, end, granularity: 'monthly' }), [start, end]);
  const data = useReport('signal_age_of_money', params) as {
    currentAge: number | null;
    trend: 'up' | 'down' | 'stable';
    insufficientData: boolean;
  } | null;
  return (
    <Card title={t('Age of money')} onOpen={onOpen} testId="age-of-money-card">
      {!data ? (
        <Loading />
      ) : data.currentAge == null || data.insufficientData ? (
        <span className="t-dim">{t('Not enough income history yet.')}</span>
      ) : (
        <span className="s-big s-money">
          {t('{{days}} days', { days: Math.round(data.currentAge) })}{' '}
          <span className={data.trend === 'up' ? 't-volt' : data.trend === 'down' ? 't-flare' : 't-dim'} style={{ fontSize: 14 }}>
            {data.trend === 'up' ? '▲' : data.trend === 'down' ? '▼' : '–'}
          </span>
        </span>
      )}
    </Card>
  );
}

// Small SVG charts in Signal colours.
function AreaChart({ values, labels }: { values: number[]; labels: string[] }) {
  if (values.length < 2) return null;
  const w = 320;
  const h = 90;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => (i / (values.length - 1)) * w;
  const y = (v: number) => h - 8 - ((v - min) / span) * (h - 16);
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h + 16}`} width="100%" role="img" aria-label="Net worth trend">
      <defs>
        <linearGradient id="s-nw" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--volt)', stopOpacity: 0.28 }} />
          <stop offset="1" style={{ stopColor: 'var(--volt)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#s-nw)" />
      <path d={line} fill="none" style={{ stroke: 'var(--volt)' }} strokeWidth="2" />
      {labels.map((label, i) =>
        i === 0 || i === labels.length - 1 ? (
          <text key={i} x={x(i)} y={h + 13} style={{ fill: 'var(--dim)' }} fontSize="10" fontFamily="var(--mono)" textAnchor={i === 0 ? 'start' : 'end'}>
            {label}
          </text>
        ) : null,
      )}
    </svg>
  );
}

function BarChart({ a, b, labels }: { a: number[]; b: number[]; labels: string[] }) {
  const w = 320;
  const h = 100;
  const max = Math.max(1, ...a, ...b);
  const n = Math.max(a.length, 1);
  const group = w / n;
  const bar = Math.min(14, group / 3);
  return (
    <svg viewBox={`0 0 ${w} ${h + 16}`} width="100%" role="img" aria-label="Income and spending by month">
      {a.map((v, i) => {
        const cx = i * group + group / 2;
        const ha = (v / max) * h;
        const hb = ((b[i] ?? 0) / max) * h;
        return (
          <g key={i}>
            <rect x={cx - bar - 1} y={h - ha} width={bar} height={ha} rx="2" style={{ fill: 'var(--volt)' }} />
            <rect x={cx + 1} y={h - hb} width={bar} height={hb} rx="2" style={{ fill: 'var(--wire)' }} />
            <text x={cx} y={h + 13} style={{ fill: 'var(--dim)' }} fontSize="10" fontFamily="var(--mono)" textAnchor="middle">
              {labels[i]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
