// One category's year: twelve months of spending against this month's plan
// and a usual month, where the money went this month, a way to cover it now
// when it went over, and a way to plan a usual month for next month.
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { useQuery as useTanstackQuery } from '@tanstack/react-query';
import type { Locale } from 'date-fns';

import { budgetBoundsQueries } from '@actual-app/web/src/budget';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';

import { useChanges } from '../../changes/ChangesProvider';
import { UNCATEGORIZED, categoryMonths, countIn, firstMonth, topPayees, usualMonths } from '../../reports/monthReport';
import { useBudgetNumbers, useReportTransactions } from '../../reports/useMonthReport';
import { Button, Header, Label, ListRow, Loading, Money, Screen } from '../../ui/kit';
import type { CoverState } from '../budget/CoverScreen';

import { useBudgetType, useCategoryInfo } from './ReportsScreen';

export function ReportCategoryScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale();
  const format = useFormat();
  const changes = useChanges();
  const budgetType = useBudgetType();
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const current = monthUtils.currentMonth();
  const asked = params.get('month');
  const month = asked && /^\d{4}-\d{2}$/.test(asked) ? asked : current;
  const info = useCategoryInfo();
  const { txs } = useReportTransactions(month);
  const { data: payees = [] } = usePayees();
  const { data: bounds } = useTanstackQuery(budgetBoundsQueries.bounds());

  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => monthUtils.subMonths(month, 11 - i)), [month]);
  const real = id !== UNCATEGORIZED;
  const budgetMonths = useMemo(() => (real && bounds ? months.filter(m => m >= bounds.start && m <= bounds.end) : []), [bounds, months, real]);
  const nextMonth = monthUtils.addMonths(month, 1);
  const hasNext = real && month === current && !!bounds && nextMonth <= bounds.end;
  const numberMonths = useMemo(() => (hasNext ? [...budgetMonths, nextMonth] : budgetMonths), [budgetMonths, hasNext, nextMonth]);
  const ids = useMemo(() => (real ? [id] : []), [id, real]);
  const numbers = useBudgetNumbers(budgetType, numberMonths, ids);

  const name = info.names.get(id) ?? '';
  const header = <Header back backLabel={t('Back')} title={name || t('Category')} />;
  if (!txs || !info.ready) {
    return (
      <Screen header={header} testId="report-category">
        <Loading />
      </Screen>
    );
  }

  const values = categoryMonths(txs, id, months);
  const usual = usualMonths(month, firstMonth(txs));
  const usualAvg = usual.length > 0 ? Math.round(categoryMonths(txs, id, usual).reduce((a, b) => a + b, 0) / usual.length) : null;
  const plan = numbers.get(`${month}:${id}`);
  const counted = budgetMonths.filter(m => {
    const n = numbers.get(`${m}:${id}`);
    return n != null && (n.spent !== 0 || n.budgeted !== 0);
  });
  const overCount = counted.filter(m => (numbers.get(`${m}:${id}`)?.balance ?? 0) < 0).length;
  const names = new Map(payees.map(p => [p.id, p.name]));
  const top = topPayees(txs, id, month);
  const count = countIn(txs, id, month);
  const monthName = monthUtils.format(month, 'MMMM', locale);
  // Over this month: cover it now. A usual month goes on next month's plan,
  // since lowering this month's plan wouldn't undo what's already spent.
  const over = real && month === current && budgetType === 'envelope' && plan != null && plan.balance < 0 ? -plan.balance : 0;
  const nextPlan = hasNext ? numbers.get(`${nextMonth}:${id}`) : undefined;
  const nextName = monthUtils.format(nextMonth, 'MMMM', locale);
  const canPlan = hasNext && usualAvg != null && usualAvg > 0 && nextPlan != null && nextPlan.budgeted !== usualAvg;

  const coverNow = () => navigate('/budget/cover', { state: { month, ids: [id] } satisfies CoverState });

  const planUsual = () => {
    if (usualAvg == null) return;
    const amount = format(usualAvg, 'financial');
    void changes.runBudgetAction(
      { month: nextMonth, type: 'budget-amount', args: { category: id, amount: usualAvg } },
      {
        title: t('Plan {{amount}} for {{name}} in {{month}}?', { amount, name, month: nextName }),
        label: t('Plan a usual month · {{name}}', { name }),
        done: t('Planned {{amount}} for {{name}} in {{month}}.', { amount, name, month: nextName }),
        source: 'reports',
        budgetType,
      },
    );
  };

  return (
    <Screen header={header} testId="report-category">
      <section className="s-card">
        <div className="s-card-head">
          <Label>{t('Last 12 months')}</Label>
        </div>
        <YearBars values={values} months={months} plan={plan?.budgeted ?? null} usual={usualAvg} locale={locale} />
        <div className="s-legend">
          <span>
            <i style={{ background: 'var(--wire)' }} /> {t('Spent')}
          </span>
          {plan != null && (
            <span>
              <i className="s-legend-dash" /> {t('Plan')}
            </span>
          )}
          {usualAvg != null && (
            <span>
              <i className="s-legend-line" /> {t('Usual month')}
            </span>
          )}
        </div>
        <div className="s-cat-stats">
          <div>
            <Label>{t('Usual month')}</Label>
            {usualAvg == null ? <span className="t-dim">{t('Not yet')}</span> : <Money value={usualAvg} tone="volt" testId="report-category-usual" />}
          </div>
          <div>
            <Label>{t('Plan')}</Label>
            {plan == null ? <span className="t-dim">–</span> : <Money value={plan.budgeted} testId="report-category-plan" />}
          </div>
          <div>
            <Label>{t('Over plan')}</Label>
            {counted.length === 0 ? (
              <span className="t-dim">–</span>
            ) : (
              <span className={overCount > 0 ? 's-money t-flare' : 's-money t-volt'}>{t('{{over}} of {{total}}', { over: overCount, total: counted.length })}</span>
            )}
          </div>
        </div>
        {over > 0 && (
          <Button variant="primary" block onClick={coverNow} data-testid="report-category-cover">
            {t('Cover the {{amount}} over now', { amount: format(over, 'financial') })}
          </Button>
        )}
        {canPlan && (
          <Button variant="secondary" block onClick={planUsual} data-testid="report-category-plan-usual">
            {t('Plan {{amount}} for {{month}}, a usual month', { amount: format(usualAvg, 'financial'), month: nextName })}
          </Button>
        )}
      </section>

      <section className="s-card">
        <div className="s-card-head">
          <Label>{t('Where it went in {{month}}', { month: monthName })}</Label>
          <Money value={values[values.length - 1]} />
        </div>
        {top.length === 0 ? (
          <span className="t-dim">{t('Nothing spent here this month.')}</span>
        ) : (
          <div>
            {top.map(p => (
              <div key={p.payee ?? 'none'} className="s-payee-line">
                <span className="s-plan-line-name">{(p.payee && names.get(p.payee)) || t('No payee')}</span>
                <span className="t-dim">{p.count === 1 ? t('once') : t('{{count}} times', { count: p.count })}</span>
                <Money value={p.amount} />
              </div>
            ))}
          </div>
        )}
      </section>
      {real && count > 0 && (
        <div style={{ margin: '4px 0 16px' }}>
          <ListRow
            icon="receipt"
            title={count === 1 ? t('See the transaction') : t('See all {{count}} transactions', { count })}
            onClick={() => navigate(`/categories/${id}?month=${month}`)}
            chevron
            testId="report-category-transactions"
          />
        </div>
      )}
    </Screen>
  );
}

function YearBars({ values, months, plan, usual, locale }: { values: number[]; months: string[]; plan: number | null; usual: number | null; locale: Locale }) {
  const w = 320;
  const h = 120;
  const max = Math.max(1, ...values, plan ?? 0, usual ?? 0) * 1.08;
  const slot = w / values.length;
  const bar = Math.min(16, slot * 0.6);
  const y = (v: number) => h - (Math.max(0, v) / max) * h;
  return (
    <svg viewBox={`0 0 ${w} ${h + 16}`} width="100%" role="img" aria-label="Spending by month against plan and a usual month" data-testid="report-category-chart">
      {values.map((v, i) => {
        const cx = i * slot + slot / 2;
        const over = plan != null && plan > 0 && v > plan;
        return (
          <g key={months[i]}>
            <rect x={cx - bar / 2} y={y(v)} width={bar} height={h - y(v)} rx="2" style={{ fill: over ? 'var(--flare)' : 'var(--wire)' }} opacity={i === values.length - 1 ? 1 : 0.75} />
            {(i % 3 === 2 || i === values.length - 1) && (
              <text x={cx} y={h + 13} style={{ fill: 'var(--dim)' }} fontSize="10" fontFamily="var(--mono)" textAnchor="middle">
                {monthUtils.format(months[i], 'MMM', locale)}
              </text>
            )}
          </g>
        );
      })}
      {plan != null && plan > 0 && <line x1="0" x2={w} y1={y(plan)} y2={y(plan)} style={{ stroke: 'var(--text-2)' }} strokeWidth="1.5" strokeDasharray="4 4" />}
      {usual != null && usual > 0 && <line x1="0" x2={w} y1={y(usual)} y2={y(usual)} style={{ stroke: 'var(--volt)' }} strokeWidth="1.5" />}
    </svg>
  );
}
