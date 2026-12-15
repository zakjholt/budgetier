// The Budget tab: month header, the three totals, and every category with
// Budgeted, Spent and Balance columns, for envelope and tracking budgets.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import type { CategoryEntity } from '@actual-app/core/types/models';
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

import { Banner, Button, Header, IconButton, Label, Loading, Money, Screen } from '../../ui/kit';
import { useSyncNow } from '../../ui/useSyncNow';

import { BudgetTable } from './BudgetTable';
import { CategorySheet } from './CategorySheet';
import type { CoverState } from './CoverScreen';
import { BudgetMenuSheet } from './BudgetMenuSheet';
import { useBudgetMenus } from './useBudgetMenus';
import type { BudgetType } from './useBudgetMenus';

function Totals({
  label,
  value,
  testId,
  budgeted,
  spent,
  onSummary,
}: {
  label: string;
  value: number;
  testId: string;
  budgeted: number;
  spent: number;
  onSummary: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="s-totals">
      <button type="button" className="s-totals-main" onClick={onSummary} data-testid={testId}>
        <Label>{label}</Label>
        <Money value={value} tone={value < 0 ? 'flare' : 'volt'} />
      </button>
      <div className="s-totals-side">
        <span>
          {t('Budgeted')} <Money value={budgeted} testId="total-budgeted" />
        </span>
        <span>
          {t('Spent')} <Money value={spent} testId="total-spent" />
        </span>
      </div>
    </div>
  );
}

function EnvelopeStats({ onSummary }: { onSummary: () => void }) {
  const { t } = useTranslation();
  const toBudget = useSheetValue<'envelope-budget', 'to-budget'>(envelopeBudget.toBudget) ?? 0;
  const budgeted = useSheetValue<'envelope-budget', 'total-budgeted'>(envelopeBudget.totalBudgeted) ?? 0;
  const spent = useSheetValue<'envelope-budget', 'total-spent'>(envelopeBudget.totalSpent) ?? 0;
  return (
    <Totals
      label={toBudget < 0 ? t('Overbudgeted') : t('To budget')}
      value={toBudget}
      testId="to-budget"
      budgeted={-budgeted}
      spent={-spent}
      onSummary={onSummary}
    />
  );
}

function TrackingStats({ onSummary }: { onSummary: () => void }) {
  const { t } = useTranslation();
  const saved = useSheetValue<'tracking-budget', 'real-saved'>(trackingBudget.totalSaved) ?? 0;
  const budgeted = useSheetValue<'tracking-budget', 'total-budgeted'>(trackingBudget.totalBudgetedExpense) ?? 0;
  const spent = useSheetValue<'tracking-budget', 'total-spent'>(trackingBudget.totalSpent) ?? 0;
  return <Totals label={t('Saved')} value={saved} testId="saved" budgeted={budgeted} spent={-spent} onSummary={onSummary} />;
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
          <Button
            variant="ghost"
            onClick={() => {
              // Go straight into the first one; Save moves on to the next.
              const ids = [...new Set(transactions.map(tx => tx.parent_id ?? tx.id))];
              if (ids.length) navigate(`/transactions/${ids[0]}`, { state: { queue: { ids } } });
              else navigate('/categories/uncategorized');
            }}
            style={{ height: 28, color: 'var(--flare)' }}
            data-testid="categorize"
          >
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
  const navigate = useNavigate();
  const toBudget = useSheetValue<'envelope-budget', 'to-budget'>(envelopeBudget.toBudget);
  const { categories: overspent } = useOverspentCategories({ month });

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
                  budgetType === 'envelope'
                    ? navigate('/budget/cover', { state: { month, ids: overspent.map(c => c.id) } satisfies CoverState })
                    : dispatch(
                        pushModal({
                          modal: {
                            name: 'category-autocomplete',
                            options: {
                              title: t('Overspent categories'),
                              month,
                              categoryGroups: menus.groups
                                .filter(g => overspent.some(c => c.group === g.id))
                                .map(g => ({ ...g, categories: overspent.filter(c => c.group === g.id) })),
                              showHiddenCategories: true,
                              onSelect: null,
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
  const navigate = useNavigate();
  const syncNow = useSyncNow();
  const locale = useLocale();
  const spreadsheet = useSpreadsheet();
  const [budgetTypePref] = useSyncedPref('budgetType');
  const budgetType: BudgetType = budgetTypePref === 'tracking' ? 'tracking' : 'envelope';
  const currentMonth = monthUtils.currentMonth();
  const [month = currentMonth, setMonth] = useLocalPref('budget.startMonth');
  const { data: bounds } = useQuery(budgetBoundsQueries.bounds());
  const [readyMonth, setReadyMonth] = useState<string | null>(null);
  const menus = useBudgetMenus({ month, budgetType });
  const [openId, setOpenId] = useState<string | null>(null);
  const [budgetMenu, setBudgetMenu] = useState(false);
  const openCategory = openId ? menus.categories.find(c => c.id === openId) : undefined;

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
      left={<IconButton icon="menu" label={t('Budget menu')} onClick={() => setBudgetMenu(true)} />}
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
          {menus.goalsEnabled && (
            <button type="button" className="s-pill" onClick={() => navigate(`/goals?month=${month}`)} data-testid="budget-goals">
              {t('Goals')}
            </button>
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
    <Screen onRefresh={syncNow} header={header} testId="budget-screen">
      <SheetNameProvider name={monthUtils.sheetForMonth(month)}>
        {budgetType === 'envelope' ? <EnvelopeStats onSummary={menus.openSummary} /> : <TrackingStats onSummary={menus.openSummary} />}
        <UncategorizedBanner />
        <OverBanners month={month} budgetType={budgetType} menus={menus} />
        <BudgetTable month={month} budgetType={budgetType} menus={menus} onOpen={(c: CategoryEntity) => setOpenId(c.id)} />
        {openCategory && (
          <CategorySheet
            key={openCategory.id}
            category={openCategory}
            month={month}
            budgetType={budgetType}
            menus={menus}
            onClose={() => setOpenId(null)}
          />
        )}
        {budgetMenu && <BudgetMenuSheet showHidden={menus.showHidden} onToggleHidden={menus.toggleHidden} onAddGroup={menus.openNewGroup} onClose={() => setBudgetMenu(false)} />}
        <div style={{ padding: 16 }}>
          <Button variant="ghost" icon="plus" block onClick={menus.openNewGroup}>
            {t('Add a category group')}
          </Button>
        </div>
      </SheetNameProvider>
    </Screen>
  );
}

