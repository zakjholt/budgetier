// The Budget tab: month header, the three totals, and every category with
// Budgeted, Spent and Balance columns, for envelope and tracking budgets.
import { useEffect, useState } from 'react';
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
import { SheetNameProvider } from '@actual-app/web/src/hooks/useSheetName';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { useSpreadsheet } from '@actual-app/web/src/hooks/useSpreadsheet';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { AskButton } from '../../assistant/AskSheet';
import { Button, Header, IconButton, Label, Loading, Money, Screen } from '../../ui/kit';
import { useSyncNow } from '../../ui/useSyncNow';
import { ViewChips, ViewEditor, ViewPanel } from '../../views/BudgetViews';
import { useSelectedView, useViews } from '../../views/useViews';
import type { BudgetView } from '../../views/views';

import { BudgetTable } from './BudgetTable';
import { CategorySheet } from './CategorySheet';
import { takeReopenSheet } from './GoalCard';
import { BudgetMenuSheet } from './BudgetMenuSheet';
import { BudgetMath, NextStep } from './NextStep';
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
      <button
        type="button"
        className="s-totals-main"
        onClick={onSummary}
        data-testid={testId}
        aria-label={t('{{label}}: show how it adds up', { label })}
      >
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
  // Coming back from a category's goals opens its sheet again, where the goal now shows.
  const [openId, setOpenId] = useState<string | null>(() => takeReopenSheet());
  const [budgetMenu, setBudgetMenu] = useState(false);
  const [math, setMath] = useState(false);
  const openCategory = openId ? menus.categories.find(c => c.id === openId) : undefined;
  const [views, saveViews] = useViews();
  const [selectedId, setSelectedId] = useSelectedView();
  const selectedView = views.find(v => v.id === selectedId) ?? null;
  const [editing, setEditing] = useState<BudgetView | 'new' | null>(null);

  const saveView = (view: BudgetView) => {
    const exists = views.some(v => v.id === view.id);
    saveViews(exists ? views.map(v => (v.id === view.id ? view : v)) : [...views, view]);
    setSelectedId(view.id);
    setEditing(null);
  };
  const deleteView = (id: string) => {
    saveViews(views.filter(v => v.id !== id));
    setSelectedId(null);
    setEditing(null);
  };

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
      left={
        <>
          <IconButton icon="menu" label={t('Budget menu')} onClick={() => setBudgetMenu(true)} />
          <AskButton screen={{ kind: 'budget', month, label: monthUtils.format(month, 'MMMM yyyy', locale) }} />
        </>
      }
      center={
        <div className="s-monthbar">
          <IconButton icon="chevronLeft" label={t('Previous month')} disabled={!canPrev} onClick={() => setMonth(monthUtils.subMonths(month, 1))} />
          <span className="s-month" data-testid="month" aria-live="polite">
            {monthUtils.format(month, 'MMM yyyy', locale).toUpperCase()}
          </span>
          <IconButton icon="chevronRight" label={t('Next month')} disabled={!canNext} onClick={() => setMonth(monthUtils.addMonths(month, 1))} />
        </div>
      }
      right={
        <>
          {month !== currentMonth && (
            <IconButton icon="calendar" label={t('This month')} onClick={() => setMonth(currentMonth)} />
          )}
          {menus.categories.some(c => !!c.goal_def) && (
            <button type="button" className="s-pill" onClick={() => navigate(`/goals?month=${month}`)} data-testid="budget-goals">
              {t('Goals')}
            </button>
          )}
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
        <ViewChips views={views} selected={selectedView?.id ?? null} onSelect={setSelectedId} onNew={() => setEditing('new')} />
        {selectedView ? (
          <ViewPanel
            view={selectedView}
            month={month}
            budgetType={budgetType}
            categories={menus.categories}
            onOpen={(c: CategoryEntity) => setOpenId(c.id)}
            onEdit={() => setEditing(selectedView)}
          />
        ) : (
          <>
            {budgetType === 'envelope' ? <EnvelopeStats onSummary={() => setMath(true)} /> : <TrackingStats onSummary={() => setMath(true)} />}
            <NextStep month={month} budgetType={budgetType} menus={menus} />
            <BudgetTable month={month} budgetType={budgetType} menus={menus} onOpen={(c: CategoryEntity) => setOpenId(c.id)} />
          </>
        )}
        {editing && (
          <ViewEditor
            view={editing === 'new' ? null : editing}
            groups={menus.groups}
            showHidden={menus.showHidden}
            takenNames={views.filter(v => editing === 'new' || v.id !== editing.id).map(v => v.name)}
            onSave={saveView}
            onDelete={deleteView}
            onClose={() => setEditing(null)}
          />
        )}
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
        {math && <BudgetMath month={month} budgetType={budgetType} onClose={() => setMath(false)} />}
        {budgetMenu && <BudgetMenuSheet showHidden={menus.showHidden} onToggleHidden={menus.toggleHidden} onAddGroup={menus.openNewGroup} onClose={() => setBudgetMenu(false)} />}
        {!selectedView && (
          <div style={{ padding: 16 }}>
            <Button variant="ghost" icon="plus" block onClick={menus.openNewGroup}>
              {t('Add a category group')}
            </Button>
          </div>
        )}
      </SheetNameProvider>
    </Screen>
  );
}

