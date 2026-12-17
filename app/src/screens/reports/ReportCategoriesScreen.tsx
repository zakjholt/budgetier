// Choose your discretionary categories: the spending you decide on day to
// day. Reports look only at these, for what's left to spend and what's
// different from usual. Categories you haven't set use the report's own
// guess, which leaves bills and savings off. Choices sync with the budget.
import { useTranslation } from 'react-i18next';

import * as monthUtils from '@actual-app/core/shared/months';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';

import type { ReportTx } from '../../reports/monthReport';
import { useDiscretionary, useReportTransactions } from '../../reports/useMonthReport';
import { Header, Loading, Screen, Section, cx } from '../../ui/kit';

import { useBudgetType, useCategoryInfo } from './ReportsScreen';

export function ReportCategoriesScreen() {
  const { t } = useTranslation();
  const month = monthUtils.currentMonth();
  const { txs } = useReportTransactions(month);
  const info = useCategoryInfo();
  const header = <Header back title={t('Discretionary categories')} />;
  return (
    <Screen header={header} testId="report-categories">
      {!txs || !info.ready ? <Loading /> : <CategorySwitches txs={txs} info={info} month={month} />}
    </Screen>
  );
}

function CategorySwitches({ txs, info, month }: { txs: readonly ReportTx[]; info: ReturnType<typeof useCategoryInfo>; month: string }) {
  const { t } = useTranslation();
  const budgetType = useBudgetType();
  const plan = useDiscretionary(budgetType, month, txs, info.incomeIds, info.expenseIds);
  const { data } = useCategories();
  const groups = (data?.grouped ?? []).filter(g => !g.is_income);
  if (!plan) return <Loading />;
  return (
    <>
      <p className="s-report-sub s-kinds-intro">
        {t('Reports look only at the categories switched on here, for what’s left to spend and what’s different from usual. Bills and savings start switched off.')}
      </p>
      {groups.map(g => {
        const cats = (g.categories ?? []).filter(c => !c.hidden);
        if (cats.length === 0) return null;
        return (
          <Section key={g.id} title={g.name}>
            {cats.map(c => {
              const on = plan.discretionary.has(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  className="s-kind-row"
                  onClick={() => plan.setPick(c.id, !on)}
                  data-testid={`report-discretionary-${c.name}`}
                >
                  <span className="s-kind-name">{c.name}</span>
                  <span className={cx('s-switch', on && 's-switch-on')} aria-hidden="true">
                    <span />
                  </span>
                </button>
              );
            })}
          </Section>
        );
      })}
    </>
  );
}
