import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import type { CategoryEntity, CategoryGroupEntity } from '@actual-app/core/types/models';

import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { Icon } from '../../ui/icons';
import { Label, Money, cx, toneFor } from '../../ui/kit';

import type { BudgetType, useBudgetMenus } from './useBudgetMenus';
import { useCategoryGoal } from './useCategoryGoal';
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
function goalPercent(have: number, goal: number) {
  if (have >= goal) return 100;
  if (goal <= 0) return 0;
  return Math.min(99, Math.floor(Math.max(0, have / goal) * 100));
}

function GoalLine({
  category,
  goal,
  budgeted,
  balance,
  onFill,
}: {
  category: CategoryEntity;
  goal: CategoryGoal;
  budgeted: number;
  balance: number;
  onFill: () => void;
}) {
  const { t } = useTranslation();
  const priority = goal.priority != null ? <span className="s-goal-prio">{t('P{{n}}', { n: goal.priority })}</span> : null;

  if (goal.long) {
    const pct = goalPercent(balance, goal.goal);
    return pct >= 100 ? (
      <span className="s-goal t-volt" data-testid="goal" aria-label={t('{{name}} has reached its goal', { name: category.name })}>
        <Icon name="check" size={10} /> {t('goal')}
      </span>
    ) : (
      <span className="s-goal t-wire" data-testid="goal">
        {t('{{pct}}% saved', { pct })}
        {priority}
      </span>
    );
  }

  if (budgeted >= goal.goal) {
    return (
      <span className="s-goal t-volt" data-testid="goal" aria-label={t('{{name}} is funded to its goal', { name: category.name })}>
        <Icon name="check" size={10} /> {t('goal')}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="s-goal s-goal-fill t-flare"
      data-testid="goal"
      onClick={onFill}
      aria-label={t('Fill {{name}} from its goal', { name: category.name })}
    >
      {t('of')}&nbsp;<Money value={goal.goal} />
      {priority}
    </button>
  );
}

function CategoryRow({
  category,
  month,
  budgetType,
  menus,
}: {
  category: CategoryEntity;
  month: string;
  budgetType: BudgetType;
  menus: Menus;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const b = bindings(budgetType);
  const budgeted = useValue(b.catBudgeted(category.id));
  const spent = useValue(b.catSumAmount(category.id));
  const balance = useValue(b.catBalance(category.id));
  const carryover = useSheetValue(b.catCarryover(category.id) as never) as boolean | null;
  const isEnvelopeIncome = category.is_income && budgetType === 'envelope';
  const tone = balanceTone(balance, category, budgetType);
  const goal = useCategoryGoal(category, month, budgetType, menus.goalsEnabled, budgeted);

  return (
    <div className={cx('s-cat', category.hidden && 's-cat-hidden')} data-testid={`category-${category.name}`}>
      <button type="button" className="s-cat-name" onClick={() => menus.openCategoryMenu(category)}>
        {category.name}
      </button>
      {isEnvelopeIncome ? (
        <span />
      ) : goal ? (
        <div className="s-cell s-cell-goal">
          <button
            type="button"
            className="s-cell-amt"
            onClick={() => menus.openBudgetMenu(category)}
            aria-label={t('Budgeted for {{name}}', { name: category.name })}
            data-testid="budgeted"
          >
            <Money value={budgeted} tone={budgeted === 0 ? 'dim' : 'text'} />
          </button>
          <GoalLine category={category} goal={goal} budgeted={budgeted} balance={balance} onFill={() => menus.fillGoal(category)} />
        </div>
      ) : (
        <button
          type="button"
          className="s-cell"
          onClick={() => menus.openBudgetMenu(category)}
          aria-label={t('Budgeted for {{name}}', { name: category.name })}
          data-testid="budgeted"
        >
          <Money value={budgeted} tone={budgeted === 0 ? 'dim' : 'text'} />
        </button>
      )}
      {isEnvelopeIncome ? (
        <span />
      ) : (
        <button
          type="button"
          className="s-cell"
          onClick={() => navigate(`/categories/${category.id}?month=${month}`)}
          aria-label={t('Transactions in {{name}}', { name: category.name })}
          data-testid="spent"
        >
          <Money value={spent} tone="dim" />
        </button>
      )}
      <button
        type="button"
        className="s-cell"
        onClick={() =>
          isEnvelopeIncome ? navigate(`/categories/${category.id}?month=${month}`) : menus.openBalanceMenu(category, balance)
        }
        aria-label={isEnvelopeIncome ? t('Received in {{name}}', { name: category.name }) : t('Balance of {{name}}', { name: category.name })}
        data-testid="balance"
      >
        <span className={cx('s-balance', `t-${tone}`)}>
          {carryover && <Icon name="arrowDown" size={11} style={{ marginRight: 2 }} />}
          <Money value={isEnvelopeIncome ? spent : balance} />
        </span>
      </button>
    </div>
  );
}

function GroupRow({
  group,
  budgetType,
  menus,
  collapsed,
  onToggle,
}: {
  group: CategoryGroupEntity;
  budgetType: BudgetType;
  menus: Menus;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const b = bindings(budgetType);
  const budgeted = useValue(b.groupBudgeted(group.id));
  const spent = useValue(b.groupSumAmount(group.id));
  const balance = useValue(b.groupBalance(group.id));
  const isEnvelopeIncome = group.is_income && budgetType === 'envelope';
  return (
    <div className={cx('s-group', group.hidden && 's-cat-hidden')} data-testid={`group-${group.name}`}>
      <span className="s-group-name">
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? t('Show {{name}}', { name: group.name }) : t('Hide {{name}}', { name: group.name })}
          aria-expanded={!collapsed}
          style={{ background: 'none', border: 0, padding: 0, color: 'var(--dim)', display: 'flex' }}
        >
          <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={12} />
        </button>
        <button
          type="button"
          onClick={() => menus.openGroupMenu(group)}
          style={{ background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', letterSpacing: 'inherit', textTransform: 'inherit', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {group.name}
        </button>
      </span>
      {isEnvelopeIncome ? <span /> : <Money value={budgeted} />}
      {isEnvelopeIncome ? <span /> : <Money value={spent} />}
      <Money value={isEnvelopeIncome ? spent : balance} className={cx(!group.is_income && `t-${toneFor(balance)}`)} />
    </div>
  );
}

export function BudgetTable({ month, budgetType, menus }: { month: string; budgetType: BudgetType; menus: Menus }) {
  const { t } = useTranslation();
  const [collapsed = [], setCollapsed] = useLocalPref('budget.collapsed');
  const visibleGroups = menus.groups.filter(g => menus.showHidden || !g.hidden);
  const expense = visibleGroups.filter(g => !g.is_income);
  const income = visibleGroups.filter(g => g.is_income);

  const toggle = (id: string) =>
    setCollapsed(collapsed.includes(id) ? collapsed.filter(c => c !== id) : [...collapsed, id]);

  const renderGroup = (group: CategoryGroupEntity) => (
    <div key={group.id}>
      <GroupRow group={group} budgetType={budgetType} menus={menus} collapsed={collapsed.includes(group.id)} onToggle={() => toggle(group.id)} />
      {!collapsed.includes(group.id) &&
        (group.categories ?? [])
          .filter(c => menus.showHidden || !c.hidden)
          .map(category => (
            <CategoryRow key={category.id} category={category} month={month} budgetType={budgetType} menus={menus} />
          ))}
    </div>
  );

  return (
    <div role="table" aria-label={t('Budget')}>
      <div className="s-budget-head">
        <Label>{t('Category')}</Label>
        <Label>{t('Budgeted')}</Label>
        <Label>{t('Spent')}</Label>
        <Label>{t('Balance')}</Label>
      </div>
      {expense.map(renderGroup)}
      {income.length > 0 && (
        <>
          <div className="s-budget-head s-income-head">
            <Label>{t('Income')}</Label>
            <Label>{budgetType === 'tracking' ? t('Budgeted') : ''}</Label>
            <Label>{budgetType === 'tracking' ? t('Received') : ''}</Label>
            <Label>{budgetType === 'tracking' ? t('Balance') : t('Received')}</Label>
          </div>
          {income.map(renderGroup)}
        </>
      )}
    </div>
  );
}
