// Choose how each category counts in the Reports tab: everyday spending, a
// bill, or left out (like savings). Categories you don't set use the
// report's own guess, shown as "Automatic". Picks sync with the budget.
import { useTranslation } from 'react-i18next';

import * as monthUtils from '@actual-app/core/shared/months';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';

import type { ReportKind } from '../../reports/monthReport';
import { useMonthKinds, useReportTransactions } from '../../reports/useMonthReport';
import { Header, Loading, Screen, Section, Select } from '../../ui/kit';

import { useBudgetType, useCategoryInfo } from './ReportsScreen';

export function ReportCategoriesScreen() {
  const { t } = useTranslation();
  const month = monthUtils.currentMonth();
  const { txs } = useReportTransactions(month);
  const info = useCategoryInfo();
  const header = <Header back title={t('Report categories')} />;
  if (!txs || !info.ready) {
    return (
      <Screen header={header}>
        <Loading />
      </Screen>
    );
  }
  return (
    <Screen header={header} testId="report-categories">
      <KindList txs={txs} info={info} month={month} />
    </Screen>
  );
}

function KindList({ txs, info, month }: { txs: NonNullable<ReturnType<typeof useReportTransactions>['txs']>; info: ReturnType<typeof useCategoryInfo>; month: string }) {
  const { t } = useTranslation();
  const budgetType = useBudgetType();
  const plan = useMonthKinds(budgetType, month, txs, info.incomeIds, info.expenseIds);
  const { data } = useCategories();
  const groups = (data?.grouped ?? []).filter(g => !g.is_income);
  if (!plan) return <Loading />;
  const label: Record<ReportKind, string> = { everyday: t('Everyday'), bill: t('Bill'), out: t('Left out') };
  return (
    <>
      <p className="s-report-sub s-kinds-intro">
        {t('Everyday categories make up what you have left to spend. Bills show as one line. Left out categories, like savings, don’t count in the plan or in what’s different from usual.')}
      </p>
      {groups.map(g => (
        <Section key={g.id} title={g.name}>
          {(g.categories ?? [])
            .filter(c => !c.hidden)
            .map(c => {
              const auto = plan.auto.get(c.id) ?? 'everyday';
              const picked = plan.picked.get(c.id);
              return (
                <label key={c.id} className="s-kind-row">
                  <span className="s-kind-name">{c.name}</span>
                  <Select
                    value={picked ?? ''}
                    aria-label={t('How {{name}} counts', { name: c.name })}
                    data-testid={`report-kind-${c.name}`}
                    onChange={e => plan.setKind(c.id, (e.target.value || null) as ReportKind | null)}
                  >
                    <option value="">{t('Automatic ({{kind}})', { kind: label[auto] })}</option>
                    <option value="everyday">{label.everyday}</option>
                    <option value="bill">{label.bill}</option>
                    <option value="out">{label.out}</option>
                  </Select>
                </label>
              );
            })}
        </Section>
      ))}
    </>
  );
}
