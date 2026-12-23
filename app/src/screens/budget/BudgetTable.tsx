import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { CategoryEntity, CategoryGroupEntity } from '@actual-app/core/types/models';

import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { Icon } from '../../ui/icons';
import { IconButton, Label, Money, cx, toneFor } from '../../ui/kit';

import { GroupOptions } from './GroupOptions';
import type { BudgetType, useBudgetMenus } from './useBudgetMenus';
import { goalNeed, useCategoryGoal } from './useCategoryGoal';
import type { CategoryGoal } from './useCategoryGoal';

type Menus = ReturnType<typeof useBudgetMenus>;

function bindings(budgetType: BudgetType) {
  return budgetType === 'envelope' ? envelopeBudget : trackingBudget;
}

function useValue(binding: { name: string; value?: number } | string): number {
  return (useSheetValue(binding as never) as number | null) ?? 0;
}

function balanceTone(balance: number, category: CategoryEntity, budgetType: BudgetType) {
  if (category.is_income) {
    return budgetType === 'tracking' ? (balance < 0 ? 'flare' : balance > 0 ? 'volt' : 'dim') : 'dim';
  }
  return toneFor(balance);
}

// Whole percent of a goal reached, rounded down so it only reads 100 once met,
// the same way desktop Actual counts it.
export function goalPercent(have: number, goal: number) {
  if (have >= goal) return 100;
  if (goal <= 0) return 0;
  return Math.min(99, Math.floor(Math.max(0, have / goal) * 100));
}

// What a category's goal still needs this month, for display only. A goal
// that's met shows nothing: the green balance already says so. Filling
// happens in the category sheet, never from the list.
function GoalNote({ goal, budgeted, balance }: { goal: CategoryGoal; budgeted: number; balance: number }) {
  const { t } = useTranslation();
  let note: ReactNode = null;
  if (goal.long) {
    const pct = goalPercent(balance, goal.goal);
    if (pct < 100) {
      note = (
        <span className="s-cat-goal t-wire" data-testid="goal">
          {t('{{pct}}% saved', { pct })}
        </span>
      );
    }
  } else {
    const need = goalNeed(goal, budgeted);
    if (need > 0) {
      note = (
        <span className="s-cat-goal t-flare" data-testid="goal">
          {t('needs')}&nbsp;<Money value={need} />
        </span>
      );
    }
  }
  if (!note) return null;
  return (
    <>
      <span aria-hidden="true">·</span>
      {note}
    </>
  );
}

// One button per category: its full name, what's budgeted and spent, and its
// balance. Tapping opens the category sheet, where every action lives.
function CategoryRow({
  category,
  month,
  budgetType,
  menus,
  onOpen,
}: {
  category: CategoryEntity;
  month: string;
  budgetType: BudgetType;
  menus: Menus;
  onOpen: (category: CategoryEntity) => void;
}) {
  const { t } = useTranslation();
  const b = bindings(budgetType);
  const budgeted = useValue(b.catBudgeted(category.id));
  const spent = useValue(b.catSumAmount(category.id));
  const balance = useValue(b.catBalance(category.id));
  const carryover = useSheetValue(b.catCarryover(category.id) as never) as boolean | null;
  const isEnvelopeIncome = category.is_income && budgetType === 'envelope';
  const tone = balanceTone(balance, category, budgetType);
  const goal = useCategoryGoal(category, month, budgetType, menus.goalsEnabled, budgeted);

  return (
    <button
      type="button"
      className={cx('s-cat', category.hidden && 's-cat-hidden')}
      data-testid={`category-${category.name}`}
      onClick={() => onOpen(category)}
    >
      <span className="s-cat-main">
        <span className="s-cat-name">{category.name}</span>
        {!isEnvelopeIncome && (
          <span className="s-cat-sub">
            <span>
              <Money value={budgeted} testId="budgeted" /> {t('budgeted')}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <Money value={category.is_income ? spent : -spent} testId="spent" />{' '}
              {category.is_income ? t('received') : t('spent')}
            </span>
            {goal && <GoalNote goal={goal} budgeted={budgeted} balance={balance} />}
          </span>
        )}
      </span>
      <span className={cx('s-balance', `t-${tone}`)} data-testid="balance">
        {carryover && <Icon name="arrowDown" size={11} style={{ marginRight: 2 }} />}
        <Money value={isEnvelopeIncome ? spent : balance} />
      </span>
    </button>
  );
}

function GroupRow({
  group,
  budgetType,
  collapsed,
  onToggle,
  onOptions,
}: {
  group: CategoryGroupEntity;
  budgetType: BudgetType;
  collapsed: boolean;
  onToggle: () => void;
  onOptions: (group: CategoryGroupEntity) => void;
}) {
  const { t } = useTranslation();
  const b = bindings(budgetType);
  const spent = useValue(b.groupSumAmount(group.id));
  const balance = useValue(b.groupBalance(group.id));
  const isEnvelopeIncome = group.is_income && budgetType === 'envelope';
  return (
    <div className={cx('s-group', group.hidden && 's-cat-hidden')} data-testid={`group-${group.name}`}>
      <button
        type="button"
        className="s-group-toggle"
        onClick={onToggle}
        aria-label={collapsed ? t('Show {{name}}', { name: group.name }) : t('Hide {{name}}', { name: group.name })}
        aria-expanded={!collapsed}
      >
        <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={12} />
        <span className="s-group-name">{group.name}</span>
        <Money value={isEnvelopeIncome ? spent : balance} className={cx(!group.is_income && `t-${toneFor(balance)}`)} />
      </button>
      <IconButton icon="more" label={t('{{name}} options', { name: group.name })} onClick={() => onOptions(group)} />
    </div>
  );
}

export function BudgetTable({
  month,
  budgetType,
  menus,
  onOpen,
}: {
  month: string;
  budgetType: BudgetType;
  menus: Menus;
  onOpen: (category: CategoryEntity) => void;
}) {
  const { t } = useTranslation();
  const [collapsed = [], setCollapsed] = useLocalPref('budget.collapsed');
  const [optionsFor, setOptionsFor] = useState<CategoryGroupEntity | null>(null);
  const visibleGroups = menus.groups.filter(g => menus.showHidden || !g.hidden);
  const expense = visibleGroups.filter(g => !g.is_income);
  const income = visibleGroups.filter(g => g.is_income);

  const toggle = (id: string) =>
    setCollapsed(collapsed.includes(id) ? collapsed.filter(c => c !== id) : [...collapsed, id]);

  const renderGroup = (group: CategoryGroupEntity) => (
    <div className="s-groupbox" key={group.id}>
      <GroupRow group={group} budgetType={budgetType} collapsed={collapsed.includes(group.id)} onToggle={() => toggle(group.id)} onOptions={setOptionsFor} />
      {!collapsed.includes(group.id) &&
        (group.categories ?? [])
          .filter(c => menus.showHidden || !c.hidden)
          .map(category => (
            <CategoryRow key={category.id} category={category} month={month} budgetType={budgetType} menus={menus} onOpen={onOpen} />
          ))}
    </div>
  );

  return (
    <div aria-label={t('Budget')} role="region">
      {expense.map(renderGroup)}
      {income.length > 0 && (
        <>
          <div className="s-budget-head s-income-head">
            <Label>{t('Income')}</Label>
          </div>
          {income.map(renderGroup)}
        </>
      )}
      {optionsFor && (
        <GroupOptions
          group={menus.groups.find(g => g.id === optionsFor.id) ?? optionsFor}
          actions={menus.groupActions}
          onClose={() => setOptionsFor(null)}
        />
      )}
    </div>
  );
}
