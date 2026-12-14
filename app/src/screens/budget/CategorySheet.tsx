// The one place a category's money moves: tapping a budget row opens this
// sheet with its numbers, what its goal needs, and every action, each one
// spelled out so nothing changes from a stray tap on the list.
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import type { CategoryEntity } from '@actual-app/core/types/models';

import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { Icon, type IconName } from '../../ui/icons';
import { Button, Label, Money, cx, toneFor } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

import { goalPercent } from './BudgetTable';
import type { CoverState } from './CoverScreen';
import { goalNeed, useCategoryGoal } from './useCategoryGoal';
import type { BudgetType, useBudgetMenus } from './useBudgetMenus';

type Menus = ReturnType<typeof useBudgetMenus>;

function useValue(binding: unknown): number {
  return (useSheetValue(binding as never) as number | null) ?? 0;
}

function Action({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" className="s-option" onClick={onClick}>
      <Icon name={icon} size={18} />
      <span style={{ flex: 1 }}>{label}</span>
      <Icon name="chevronRight" size={16} />
    </button>
  );
}

export function CategorySheet({
  category,
  month,
  budgetType,
  menus,
  onClose,
}: {
  category: CategoryEntity;
  month: string;
  budgetType: BudgetType;
  menus: Menus;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const b = budgetType === 'envelope' ? envelopeBudget : trackingBudget;
  const budgeted = useValue(b.catBudgeted(category.id));
  const spent = useValue(b.catSumAmount(category.id));
  const balance = useValue(b.catBalance(category.id));
  const toBudget = useValue(envelopeBudget.toBudget);
  const goal = useCategoryGoal(category, month, budgetType, menus.goalsEnabled, budgeted);
  const isEnvelopeIncome = category.is_income && budgetType === 'envelope';
  const envelope = budgetType === 'envelope';

  // Close the sheet first, then open what was picked.
  const then = (fn: () => void) => () => {
    onClose();
    fn();
  };

  const need = goal && !goal.long ? goalNeed(goal, budgeted) : 0;

  return (
    <Sheet title={category.name} onClose={onClose} testId="category-sheet">
      <div className="s-catsheet">
        {isEnvelopeIncome ? (
          <div className="s-catsheet-stats" style={{ gridTemplateColumns: '1fr' }}>
            <div className="s-catsheet-stat">
              <Label>{t('Received')}</Label>
              <Money value={spent} />
            </div>
          </div>
        ) : (
          <div className="s-catsheet-stats">
            <div className="s-catsheet-stat">
              <Label>{t('Budgeted')}</Label>
              <Money value={budgeted} testId="sheet-budgeted" />
            </div>
            <div className="s-catsheet-stat">
              <Label>{category.is_income ? t('Received') : t('Spent')}</Label>
              <Money value={category.is_income ? spent : -spent} />
            </div>
            <div className="s-catsheet-stat">
              <Label>{category.is_income ? t('Balance') : t('Left')}</Label>
              <Money value={balance} tone={category.is_income ? undefined : toneFor(balance)} testId="sheet-balance" />
            </div>
          </div>
        )}

        {goal && !isEnvelopeIncome && (
          <div className={cx('s-catsheet-card', need > 0 && 's-catsheet-card-flare')} data-testid="sheet-goal">
            {goal.long ? (
              goalPercent(balance, goal.goal) >= 100 ? (
                <span>
                  {t('Its savings goal of')} <Money value={goal.goal} /> {t('is met.')}
                </span>
              ) : (
                <span>
                  {t('{{pct}}% of its', { pct: goalPercent(balance, goal.goal) })} <Money value={goal.goal} />{' '}
                  {t('savings goal is saved.')}
                </span>
              )
            ) : need > 0 ? (
              <>
                <span>
                  {t('Its goal needs')} <Money value={need} /> {t('more this month.')}{' '}
                  {envelope ? (
                    <>
                      {t('Filling takes it from To budget, which has')} <Money value={toBudget} />.
                    </>
                  ) : (
                    t('Filling sets this month’s budget by its template.')
                  )}
                  {goal.priority != null && <> {t('Priority {{n}}.', { n: goal.priority })}</>}
                </span>
                <Button block variant="primary" onClick={then(() => menus.fillGoal(category))}>
                  {t('Budget')}&nbsp;<Money value={need} />&nbsp;{t('for this goal')}
                </Button>
              </>
            ) : (
              <span>
                {t('Its goal of')} <Money value={goal.goal} /> {t('is met this month.')}
              </span>
            )}
          </div>
        )}

        {!category.is_income && balance < 0 && (
          <div className="s-catsheet-card s-catsheet-card-flare" data-testid="sheet-overspent">
            <span>
              {t('It’s over by')} <Money value={-balance} />.{' '}
              {envelope && t('You can cover it with money from other categories.')}
            </span>
            {envelope && (
              <Button
                block
                variant="secondary"
                onClick={then(() => navigate('/budget/cover', { state: { month, ids: [category.id] } satisfies CoverState }))}
              >
                {t('Cover overspending…')}
              </Button>
            )}
          </div>
        )}

        <div className="s-catsheet-actions">
          {!isEnvelopeIncome && (
            <Action icon="edit" label={t('Change budgeted amount')} onClick={then(() => menus.openBudgetMenu(category))} />
          )}
          {!isEnvelopeIncome && (
            <Action
              icon={envelope ? 'transfer' : 'repeat'}
              label={envelope ? t('Move money or roll over') : t('Rollover')}
              onClick={then(() => menus.openBalanceMenu(category, balance))}
            />
          )}
          <Action
            icon="accounts"
            label={t('See transactions')}
            onClick={then(() => navigate(`/categories/${category.id}?month=${month}`))}
          />
          {menus.goalsEnabled && !isEnvelopeIncome && (
            <Action
              icon="tag"
              label={t('Goals')}
              onClick={then(() => navigate(`/categories/${category.id}/goals?month=${month}`))}
            />
          )}
          <Action icon="settings" label={t('Rename, hide, notes and more')} onClick={then(() => menus.openCategoryMenu(category))} />
        </div>
      </div>
    </Sheet>
  );
}
