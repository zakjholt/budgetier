// The goal card in a category's sheet: the one door to its goals. With no
// goal it offers one; with a goal it says what the goal needs this month and
// where it stands under the monthly limit, with a button that budgets what
// Budgetier's fill would give it.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import type { CategoryEntity } from '@actual-app/core/types/models';

import { useGoalPlacement } from '../../goals/useGoalFill';
import { Icon } from '../../ui/icons';
import { Button, Money, cx } from '../../ui/kit';

import { goalPercent } from './BudgetTable';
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
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const place = useGoalPlacement(category.id, month, budgetType, budgeted, available);
  const goals = (fresh: boolean) => {
    reopenSheetLater(category.id);
    onLeave();
    navigate(`/categories/${category.id}/goals?month=${month}${fresh ? '&new=1' : ''}`);
  };
  const plan = () => {
    onLeave();
    navigate(`/goals?month=${month}`);
  };
  const links = (
    <div className="s-goalcard-links">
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
  if (!goal) return null;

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
  const detail = place?.detail;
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

  const limit = place.limit;
  const short = place.gets < goal.goal;
  const more = Math.max(0, place.gets - budgeted);
  const after =
    place.before.length === 0
      ? t('It fills first')
      : place.before.length <= 2
        ? t('It fills after {{names}}', { names: place.before.join(t(' and ')) })
        : t('It fills after {{names}} and {{count}} more', { names: place.before.slice(0, 2).join(', '), count: place.before.length - 2 });

  if (!short) {
    return (
      <div className="s-catsheet-card s-goalcard-fits" data-testid="sheet-goal">
        <Head>{detail || t('Goal')}</Head>
        <span>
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

  const scale = Math.max(place.asked, limit ?? 0, 1);
  const fits = Math.min(place.asked, limit ?? place.pool) / scale;
  const past = Math.max(0, place.asked - (limit ?? place.pool)) / scale;
  return (
    <div className={cx('s-catsheet-card', 's-catsheet-card-flare')} data-testid="sheet-goal">
      <Head>{detail || t('Goal')}</Head>
      <span data-testid="sheet-goal-short">
        {place.stoppedBy === 'limit' && limit != null ? (
          <>
            {t('A normal month runs out before {{name}}. Your goals come to', { name: category.name })} <Money value={place.asked} />,{' '}
            {t('past your')} <Money value={limit} /> {t('limit, so filling gives it')} <Money value={place.gets} />.
          </>
        ) : (
          <>
            {t('The money to budget runs out before {{name}}, so filling in goal order gives it', { name: category.name })} <Money value={place.gets} />.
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
      {more > 0 && (
        <Button block variant="primary" onClick={() => onFill(place.gets)} data-testid="sheet-goal-fill">
          {t('Budget')}&nbsp;<Money value={more} />
          {place.stoppedBy === 'limit' ? <>,&nbsp;{t('up to the limit')}</> : null}
        </Button>
      )}
      <Button block variant={more > 0 ? 'secondary' : 'primary'} onClick={() => onFill(budgeted + need)} data-testid="sheet-goal-fill-all">
        {t('Budget all')}&nbsp;<Money value={need} />&nbsp;{t('anyway')}
      </Button>
      {links}
    </div>
  );
}
