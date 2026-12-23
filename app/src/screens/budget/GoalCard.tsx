// The goal card in a category's sheet: the one door to its goals. With no
// goal it offers one; with a goal it says what the goal needs this month and
// where it stands under the monthly limit, with a button that budgets what
// Budgetier's fill would give it.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';

import { monthValues } from '../../assistant/tools';
import { useChanges } from '../../changes/ChangesProvider';
import type { Cell } from '../../changes/model';
import { useGoalPlacement } from '../../goals/useGoalFill';
import { useShowError } from '../../ui/errors';
import { Icon } from '../../ui/icons';
import { Button, Money, cx } from '../../ui/kit';

import { goalPercent } from './BudgetTable';
import { setAsideCategories, useBillsDue } from './coverSources';
import { goalNeed, type CategoryGoal } from './useCategoryGoal';
import type { BudgetType } from './useBudgetMenus';

/** Set before leaving for a category's goals, so coming back opens its sheet again. */
let reopen: { id: string; at: number } | null = null;
export function reopenSheetLater(categoryId: string | null) {
  reopen = categoryId ? { id: categoryId, at: Date.now() } : null;
}
/** The category whose sheet should open on arrival, once, if it was left in the last half hour. */
export function takeReopenSheet(): string | null {
  const r = reopen;
  reopen = null;
  return r && Date.now() - r.at < 30 * 60 * 1000 ? r.id : null;
}

function hasTemplates(category: CategoryEntity) {
  const raw = (category as { goal_def?: string | null }).goal_def;
  if (!raw) return false;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) && v.length > 0;
  } catch {
    return false;
  }
}

function Head({ children }: { children: ReactNode }) {
  return (
    <span className="s-goalcard-head">
      <Icon name="target" size={16} />
      <span>{children}</span>
    </span>
  );
}

/**
 * The category to take a goal's shortfall from, picked the way Cover picks a
 * source: the most left to spend, leaving out savings, savings goals and bills
 * still due. Null while it loads or when no category has money to spare.
 */
function useSuggestedSource(categoryId: string, month: string, budgetType: BudgetType) {
  const { data: { list = [], grouped = [] } = { list: [], grouped: [] } } = useCategories();
  const billsDue = useBillsDue(month);
  const [values, setValues] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    let live = true;
    monthValues(budgetType, month)
      .then(v => live && setValues(v))
      .catch(() => live && setValues(null));
    return () => {
      live = false;
    };
  }, [budgetType, month, list]);
  return useMemo(() => {
    if (!values || !billsDue || budgetType !== 'envelope') return null;
    const groupName = new Map(grouped.map(g => [g.id, g.name]));
    const hiddenGroup = new Set(grouped.filter(g => g.hidden).map(g => g.id));
    const pool = (list as CategoryEntity[]).filter(c => c.id !== categoryId && !c.is_income && !c.hidden && !hiddenGroup.has(c.group));
    const aside = setAsideCategories(pool, id => groupName.get(id) ?? '', billsDue);
    let best: { id: string; name: string; left: number; budgeted: number } | null = null;
    for (const c of pool) {
      if (aside.has(c.id)) continue;
      const left = values.get(`leftover-${c.id}`) ?? 0;
      if (left > 0 && (!best || left > best.left)) best = { id: c.id, name: c.name, left, budgeted: values.get(`budget-${c.id}`) ?? 0 };
    }
    return best;
  }, [values, billsDue, budgetType, grouped, list, categoryId]);
}

export function GoalCard({
  category,
  month,
  budgetType,
  goal,
  budgeted,
  balance,
  available,
  onFill,
  onLeave,
  overspent = 0,
  onCoverOnly,
}: {
  category: CategoryEntity;
  month: string;
  budgetType: BudgetType;
  goal: CategoryGoal | null;
  budgeted: number;
  balance: number;
  available: number;
  /** Sets this month's budgeted amount. */
  onFill: (amount: number) => void;
  /** Closes the sheet before going to another screen. */
  onLeave: () => void;
  /** How far the category is over, when budgeting its goal would cover that too. */
  overspent?: number;
  /** Covers only what went over, for when the goal can wait. */
  onCoverOnly?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const place = useGoalPlacement(category.id, month, budgetType, budgeted, available);
  const source = useSuggestedSource(category.id, month, budgetType);
  const changes = useChanges();
  const format = useFormat();
  const showError = useShowError();
  // Budgets the whole goal now: what To budget has, and the rest from the suggested category, as one change with one Undo.
  const takeFrom = async (src: NonNullable<typeof source>, take: number, amount: number) => {
    onLeave();
    try {
      const preview = async (category: string, value: number) =>
        ((await send('budgetier/preview' as never, { name: 'budget/budget-amount', args: { month, category, amount: value } } as never)) as { changes: Cell[] })
          .changes;
      const cells = [...(await preview(src.id, src.budgeted - take)), ...(await preview(category.id, amount))];
      const applied = (await send('budgetier/apply' as never, { cells: cells.map(c => ({ dataset: c.dataset, row: c.row, column: c.column, value: c.after })) } as never)) as Cell[];
      changes.recordBudget(applied, {
        label: t('{{name}} from its goal, with money from {{source}}', { name: category.name, source: src.name }),
        done: t('{{name}} budget is now {{amount}}, with {{take}} from {{source}}.', {
          name: category.name,
          amount: format(amount, 'financial'),
          take: format(take, 'financial'),
          source: src.name,
        }),
        source: 'goals',
        month,
      });
    } catch (e) {
      showError(t('Couldn’t budget {{name}}’s goal.', { name: category.name }), e);
    }
  };
  const goals = (fresh: boolean) => {
    reopenSheetLater(category.id);
    onLeave();
    navigate(`/categories/${category.id}/goals?month=${month}${fresh ? '&new=1' : ''}`);
  };
  const plan = () => {
    onLeave();
    navigate(`/goals?month=${month}`);
  };
  // Over, with a goal that needs at least that much: one step does both.
  const both =
    overspent > 0 && goal && !goal.long ? (
      <span data-testid="sheet-goal-both">
        {t('{{name}} is', { name: category.name })} <Money value={overspent} /> {t('over, and its goal needs')} <Money value={goalNeed(goal, budgeted)} />{' '}
        {t('more. Budgeting the goal covers both.')}
      </span>
    ) : null;
  const links = (
    <div className="s-goalcard-links">
      {overspent > 0 && onCoverOnly && (
        <button type="button" className="s-link" onClick={onCoverOnly} data-testid="goal-card-cover-only">
          {t('Just cover the')}&nbsp;<Money value={overspent} />
        </button>
      )}
      <button type="button" className="s-link" onClick={() => goals(false)} data-testid="goal-card-edit">
        {t('Edit goal')}
      </button>
      <button type="button" className="s-link" onClick={plan} data-testid="goal-card-plan">
        {t('See all goals')}
      </button>
    </div>
  );

  if (!hasTemplates(category)) {
    return (
      <div className="s-catsheet-card" data-testid="goal-card-empty">
        <Head>{t('No goal yet')}</Head>
        <span>{t('Say what {{name}} needs, and Budgetier fills it for you each month, up to your monthly limit.', { name: category.name })}</span>
        <Button block variant="primary" onClick={() => goals(true)} data-testid="goal-card-set">
          {t('Set a goal')}
        </Button>
      </div>
    );
  }
  // Actual can't work out an amount for it (a leftover goal, or one it can't read): still a way in.
  if (!goal) {
    return (
      <div className="s-catsheet-card" data-testid="sheet-goal">
        <Head>{t('Goal')}</Head>
        <span>{t('Its goal has no set amount for this month. Open it to see or change it.')}</span>
        {links}
      </div>
    );
  }

  if (goal.long) {
    const pct = goalPercent(balance, goal.goal);
    return (
      <div className="s-catsheet-card" data-testid="sheet-goal">
        <Head>{t('Savings goal')}</Head>
        <span>
          {pct >= 100 ? (
            <>
              {t('Its savings goal of')} <Money value={goal.goal} /> {t('is met.')}
            </>
          ) : (
            <>
              {t('{{pct}}% of its', { pct })} <Money value={goal.goal} /> {t('savings goal is saved.')}
            </>
          )}
        </span>
        {links}
      </div>
    );
  }

  const need = goalNeed(goal, budgeted);
  type Placed = Extract<NonNullable<typeof place>, { none: false }>;
  const detail = place && !place.none ? (place as Placed).detail : undefined;
  // How far over budget the month would go if all of it went in now.
  const overBy = (amount: number) => (budgetType === 'envelope' ? Math.max(0, amount - Math.max(0, available)) : 0);
  // When all of it is more than To budget has: take the rest from the suggested category, or keep the month over budget.
  const allChoices = (amount: number, lead: boolean, anyway = false) => {
    const over = overBy(amount);
    const take = source ? Math.min(over, source.left) : 0;
    return (
      <>
        {over > 0 && source && take > 0 && (
          <Button block variant={lead ? 'primary' : 'secondary'} onClick={() => void takeFrom(source, take, budgeted + amount)} data-testid="sheet-goal-take">
            {take < over
              ? t('Budget {{amount}}, with {{take}} from {{source}}', { amount: format(Math.max(0, available) + take, 'financial'), take: format(take, 'financial'), source: source.name })
              : t('Budget all {{amount}}, with {{take}} from {{source}}', { amount: format(amount, 'financial'), take: format(take, 'financial'), source: source.name })}
          </Button>
        )}
        {overNote(amount)}
        <Button
          block
          variant={over > 0 ? (source && take > 0 ? 'ghost' : 'secondary') : lead ? 'primary' : 'secondary'}
          onClick={() => onFill(budgeted + amount)}
          data-testid={over > 0 ? 'sheet-goal-keep-over' : 'sheet-goal-fill-all'}
        >
          {over > 0 ? (
            <>
              {t('Budget all')}&nbsp;<Money value={amount} />,&nbsp;{t('over budget')}
            </>
          ) : (
            anyway ? (
              <>
                {t('Budget all')}&nbsp;<Money value={amount} />&nbsp;{t('anyway')}
              </>
            ) : (
              <>
                {t('Budget')}&nbsp;<Money value={amount} />&nbsp;{t('for this goal')}
              </>
            )
          )}
        </Button>
      </>
    );
  };
  const overNote = (amount: number) =>
    overBy(amount) > 0 ? (
      <span className="t-flare" data-testid="sheet-goal-over">
        {t('To budget has')} <Money value={Math.max(0, available)} />, {t('so budgeting all of it leaves the month')} <Money value={overBy(amount)} />{' '}
        {t('over budget.')}
      </span>
    ) : null;
  if (need <= 0) {
    return (
      <div className="s-catsheet-card" data-testid="sheet-goal">
        <Head>{detail || t('Goal')}</Head>
        <span>
          {t('Its goal of')} <Money value={goal.goal} /> {t('is met this month.')}
        </span>
        {links}
      </div>
    );
  }

  // Still working out where it stands: say what it needs, but nothing to tap yet.
  if (!place) {
    return (
      <div className="s-catsheet-card" data-testid="sheet-goal">
        <Head>{t('Goal')}</Head>
        <span>
          {t('Its goal needs')} <Money value={need} /> {t('more this month.')}
        </span>
      </div>
    );
  }

  // A goal the plan can't place: what it needs, with the same warning before it goes past To budget.
  if (place.none) {
    return (
      <div className="s-catsheet-card" data-testid="sheet-goal">
        <Head>{t('Goal')}</Head>
        {both ?? (
          <span>
            {t('Its goal needs')} <Money value={need} /> {t('more this month.')}
          </span>
        )}
        {allChoices(need, true)}
        {links}
      </div>
    );
  }

  const spot = place as Placed;
  const limit = spot.limit;
  const short = spot.gets < goal.goal;
  const more = Math.max(0, spot.gets - budgeted);
  const after =
    spot.before.length === 0
      ? t('It fills first')
      : spot.before.length <= 2
        ? t('It fills after {{names}}', { names: spot.before.join(t(' and ')) })
        : t('It fills after {{names}} and {{count}} more', { names: spot.before.slice(0, 2).join(', '), count: spot.before.length - 2 });

  if (!short) {
    return (
      <div className="s-catsheet-card s-goalcard-fits" data-testid="sheet-goal">
        <Head>{detail || t('Goal')}</Head>
        {both}
        <span hidden={!!both}>
          {t('It needs')} <Money value={need} /> {t('this month.')}{' '}
          {limit != null ? (
            <>
              {after}, {t('inside your')} <Money value={limit} /> {t('limit.')}
            </>
          ) : (
            <>{after}.</>
          )}
        </span>
        <Button block variant="primary" onClick={() => onFill(budgeted + need)} data-testid="sheet-goal-fill">
          {t('Budget')}&nbsp;<Money value={need} />&nbsp;{t('for this goal')}
        </Button>
        {links}
      </div>
    );
  }

  const scale = Math.max(spot.asked, limit ?? 0, 1);
  const fits = Math.min(spot.asked, limit ?? spot.pool) / scale;
  const past = Math.max(0, spot.asked - (limit ?? spot.pool)) / scale;
  return (
    <div className={cx('s-catsheet-card', 's-catsheet-card-flare')} data-testid="sheet-goal">
      <Head>{detail || t('Goal')}</Head>
      {/* When money runs short the goal can't cover it all, so say why; the
          link below still covers the overspending alone. */}
      <span data-testid="sheet-goal-short">
        {spot.stoppedBy === 'limit' && limit != null ? (
          <>
            {t('A normal month runs out before {{name}}. Your goals come to', { name: category.name })} <Money value={spot.asked} />,{' '}
            {t('past your')} <Money value={limit} /> {t('limit, so filling gives it')} <Money value={spot.gets} />.
          </>
        ) : more > 0 ? (
          <>
            {t('To budget runs out before {{name}}: filling in goal order gives it', { name: category.name })} <Money value={more} /> {t('more, of the')}{' '}
            <Money value={need} /> {t('it needs.')}
          </>
        ) : (
          <>
            {t('To budget has')} <Money value={Math.max(0, available)} /> {t('now, so there is nothing more to put in {{name}} yet. Its goal needs', { name: category.name })}{' '}
            <Money value={need} /> {t('more.')}
          </>
        )}
      </span>
      {limit != null && (
        <div className="s-plan-meter" role="img" aria-label={t('Goals and the limit')}>
          <div className="s-plan-meter-fill" style={{ width: `${fits * 100}%` }} />
          {past > 0 && <div className="s-plan-meter-past" style={{ left: `${fits * 100}%`, width: `${past * 100}%` }} />}
          {past > 0 && <div className="s-plan-meter-tick" style={{ left: `${fits * 100}%` }} />}
        </div>
      )}
      {more > 0 && (spot.stoppedBy === 'limit' || !source) && (
        <Button block variant="primary" onClick={() => onFill(spot.gets)} data-testid="sheet-goal-fill">
          {t('Budget')}&nbsp;<Money value={more} />
          {spot.stoppedBy === 'limit' ? <>,&nbsp;{t('up to the limit')}</> : null}
        </Button>
      )}
      {allChoices(need, !(more > 0 && (spot.stoppedBy === 'limit' || !source)), true)}
      {links}
    </div>
  );
}
