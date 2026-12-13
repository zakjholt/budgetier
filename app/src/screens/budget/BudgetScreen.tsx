// The Budget tab: month header, the three totals, and every category with
// Budgeted, Spent and Balance columns, for envelope and tracking budgets.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { useQuery } from '@tanstack/react-query';

import { budgetBoundsQueries } from '@actual-app/web/src/budget';
import { clampMonth } from '@actual-app/web/src/components/budget/MonthsContext';
import { prewarmMonth } from '@actual-app/web/src/components/budget/util';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { useOverspentCategories } from '@actual-app/web/src/hooks/useOverspentCategories';
import { SheetNameProvider } from '@actual-app/web/src/hooks/useSheetName';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { useSpreadsheet } from '@actual-app/web/src/hooks/useSpreadsheet';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { useTransactions } from '@actual-app/web/src/hooks/useTransactions';
import { pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { uncategorizedTransactions } from '@actual-app/web/src/queries';
import { useDispatch } from '@actual-app/web/src/redux';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { Icon } from '../../ui/icons';
import { Banner, Button, Header, IconButton, Label, Loading, Money, Screen, cx } from '../../ui/kit';

import { BudgetTable } from './BudgetTable';
import { useBudgetMenus } from './useBudgetMenus';
import type { BudgetType } from './useBudgetMenus';

function EnvelopeStats({ onSummary }: { onSummary: () => void }) {
  const { t } = useTranslation();
  const toBudget = useSheetValue<'envelope-budget', 'to-budget'>(envelopeBudget.toBudget) ?? 0;
  const budgeted = useSheetValue<'envelope-budget', 'total-budgeted'>(envelopeBudget.totalBudgeted) ?? 0;
  const spent = useSheetValue<'envelope-budget', 'total-spent'>(envelopeBudget.totalSpent) ?? 0;
  return (
    <div className="s-stats">
      <button
        type="button"
        className={cx('s-stat', 's-stat-accent', toBudget < 0 && 's-stat-neg')}
        onClick={onSummary}
        data-testid="to-budget"
      >
        <Label>{toBudget < 0 ? t('Overbudgeted') : t('To budget')}</Label>
        <Money value={toBudget} tone={toBudget < 0 ? 'flare' : 'volt'} />
      </button>
      <div className="s-stat" data-testid="total-budgeted">
        <Label>{t('Budgeted')}</Label>
        <Money value={-budgeted} />
      </div>
      <div className="s-stat" data-testid="total-spent">
        <Label>{t('Spent')}</Label>
        <Money value={-spent} />
      </div>
    </div>
  );
}

function TrackingStats({ onSummary }: { onSummary: () => void }) {
  const { t } = useTranslation();
  const saved = useSheetValue<'tracking-budget', 'real-saved'>(trackingBudget.totalSaved) ?? 0;
  const budgeted = useSheetValue<'tracking-budget', 'total-budgeted'>(trackingBudget.totalBudgetedExpense) ?? 0;
  const spent = useSheetValue<'tracking-budget', 'total-spent'>(trackingBudget.totalSpent) ?? 0;
  return (
    <div className="s-stats">
      <button type="button" className={cx('s-stat', 's-stat-accent', saved < 0 && 's-stat-neg')} onClick={onSummary} data-testid="saved">
        <Label>{t('Saved')}</Label>
        <Money value={saved} tone={saved < 0 ? 'flare' : 'volt'} />
      </button>
      <div className="s-stat" data-testid="total-budgeted">
        <Label>{t('Budgeted')}</Label>
        <Money value={budgeted} />
      </div>
      <div className="s-stat" data-testid="total-spent">
        <Label>{t('Spent')}</Label>
        <Money value={-spent} />
      </div>
    </div>
  );
}

function UncategorizedBanner() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const query = useMemo(() => uncategorizedTransactions().select('*'), []);
  const { transactions, isPending } = useTransactions({ query, options: { pageSize: 1000 } });
  if (isPending || transactions.length === 0) return null;
  const total = transactions.reduce((sum, tx) => sum + (tx.amount ?? 0), 0);
  return (
    <div style={{ padding: '0 16px 10px' }}>
      <Banner tone="flare" icon="alert">
        <div className="s-row">
          <span style={{ flex: 1 }}>
            {t('{{count}} transactions need a category', { count: transactions.length })} (<Money value={total} />)
          </span>
          <Button variant="ghost" onClick={() => navigate('/categories/uncategorized')} style={{ height: 28, color: 'var(--flare)' }}>
            {t('Categorize')}
          </Button>
        </div>
      </Banner>
    </div>
  );
}

function OverBanners({ month, budgetType, menus }: { month: string; budgetType: BudgetType; menus: ReturnType<typeof useBudgetMenus> }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const toBudget = useSheetValue<'envelope-budget', 'to-budget'>(envelopeBudget.toBudget);
  const { categories: overspent, amountsByCategory } = useOverspentCategories({ month });

  return (
    <>
      {budgetType === 'envelope' && toBudget != null && toBudget < 0 && (
        <div style={{ padding: '0 16px 10px' }}>
          <Banner tone="flare" icon="alert">
            <div className="s-row">
              <span style={{ flex: 1 }}>{t('You budgeted more than you have.')}</span>
              <Button variant="ghost" style={{ height: 28, color: 'var(--flare)' }} onClick={() => menus.openCoverOverbudgeted(toBudget)}>
                {t('Cover')}
              </Button>
            </div>
          </Banner>
        </div>
      )}
      {overspent.length > 0 && (
        <div style={{ padding: '0 16px 10px' }}>
          <Banner tone="flare" icon="alert">
            <div className="s-row">
              <span style={{ flex: 1 }}>{t('{{count}} categories are overspent', { count: overspent.length })}</span>
              <Button
                variant="ghost"
                style={{ height: 28, color: 'var(--flare)' }}
                onClick={() =>
                  dispatch(
                    pushModal({
                      modal: {
                        name: 'category-autocomplete',
                        options: {
                          title: budgetType === 'envelope' ? t('Cover overspending') : t('Overspent categories'),
                          month,
                          categoryGroups: menus.groups
                            .filter(g => overspent.some(c => c.group === g.id))
                            .map(g => ({ ...g, categories: overspent.filter(c => c.group === g.id) })),
                          showHiddenCategories: true,
                          onSelect:
                            budgetType === 'envelope'
                              ? (id: string) => {
                                  const category = menus.categories.find(c => c.id === id);
                                  if (category) menus.openBalanceMenu(category, -(amountsByCategory.get(id) ?? 0));
                                }
                              : null,
                          clearOnSelect: true,
                          closeOnSelect: false,
                        },
                      },
                    } as never),
                  )
                }
              >
                {budgetType === 'envelope' ? t('Cover') : t('View')}
              </Button>
            </div>
          </Banner>
        </div>
      )}
    </>
  );
}

export function BudgetScreen() {
  const { t } = useTranslation();
  const locale = useLocale();
  const spreadsheet = useSpreadsheet();
  const [budgetTypePref] = useSyncedPref('budgetType');
  const budgetType: BudgetType = budgetTypePref === 'tracking' ? 'tracking' : 'envelope';
  const currentMonth = monthUtils.currentMonth();
  const [month = currentMonth, setMonth] = useLocalPref('budget.startMonth');
  const { data: bounds } = useQuery(budgetBoundsQueries.bounds());
  const [readyMonth, setReadyMonth] = useState<string | null>(null);
  const menus = useBudgetMenus({ month, budgetType });

  useEffect(() => {
    if (!bounds) return;
    const valid = clampMonth(month, bounds);
    if (valid !== month) {
      setMonth(valid);
      return;
    }
    let cancelled = false;
    void prewarmMonth(budgetType, spreadsheet, valid).then(() => {
      if (!cancelled) setReadyMonth(valid);
    });
    return () => {
      cancelled = true;
    };
  }, [bounds, budgetType, month, setMonth, spreadsheet]);

  const canPrev = !bounds || month > bounds.start;
  const canNext = !bounds || month < bounds.end;

  const header = (
    <Header
      left={<IconButton icon="menu" label={t('Budget menu')} onClick={menus.openPageMenu} />}
      center={
        <div className="s-monthbar">
          <IconButton icon="chevronLeft" label={t('Previous month')} disabled={!canPrev} onClick={() => setMonth(monthUtils.subMonths(month, 1))} />
          <button type="button" className="s-month" onClick={menus.openMonthMenu} data-testid="month" aria-label={t('Month menu')}>
            {monthUtils.format(month, 'MMM yyyy', locale).toUpperCase()}
          </button>
          <IconButton icon="chevronRight" label={t('Next month')} disabled={!canNext} onClick={() => setMonth(monthUtils.addMonths(month, 1))} />
        </div>
      }
      right={
        <>
          {month !== currentMonth && (
            <IconButton icon="calendar" label={t('This month')} onClick={() => setMonth(currentMonth)} />
          )}
          <button type="button" className="s-pill" onClick={menus.openSummary} aria-label={t('Budget summary')}>
            {budgetType === 'envelope' ? t('Envelope') : t('Tracking')}
          </button>
        </>
      }
    />
  );

  if (readyMonth !== month) {
    return <Screen header={header}><Loading /></Screen>;
  }

  return (
    <Screen header={header} testId="budget-screen">
      <SheetNameProvider name={monthUtils.sheetForMonth(month)}>
        {budgetType === 'envelope' ? <EnvelopeStats onSummary={menus.openSummary} /> : <TrackingStats onSummary={menus.openSummary} />}
        <UncategorizedBanner />
        <OverBanners month={month} budgetType={budgetType} menus={menus} />
        <BudgetTable month={month} budgetType={budgetType} menus={menus} />
        <div style={{ padding: 16 }}>
          <Button variant="ghost" icon="plus" block onClick={menus.openPageMenu}>
            {t('Add a category group')}
          </Button>
        </div>
      </SheetNameProvider>
    </Screen>
  );
}

