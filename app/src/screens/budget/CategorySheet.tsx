// The one place a category's money moves: tapping a budget row opens this
// sheet with its numbers, what its goal needs, and every action, each one
// spelled out so nothing changes from a stray tap on the list. The budgeted
// amount is changed right here, and Move money opens as a second step of
// the same sheet, so nothing goes through Actual's desktop dialogs.
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';

import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { useChanges } from '../../changes/ChangesProvider';
import type { Cell } from '../../changes/model';
import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Icon, type IconName } from '../../ui/icons';
import { Button, Label, Money, cx, toneFor } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

import { AmountEditor } from './AmountEditor';
import type { CoverState } from './CoverScreen';
import { rankSources, setAsideCategories, TO_BUDGET, useBalances, useBillsDue } from './coverSources';
import { CategoryOptions } from './CategoryOptions';
import { GoalCard } from './GoalCard';
import { MoveMoney } from './MoveMoney';
import { goalNeed, useCategoryGoal } from './useCategoryGoal';
import type { BudgetType, useBudgetMenus } from './useBudgetMenus';

type Menus = ReturnType<typeof useBudgetMenus>;

function useValue(binding: unknown): number {
  return (useSheetValue(binding as never) as number | null) ?? 0;
}

function Action({ icon, label, sub, onClick }: { icon: IconName; label: string; sub?: string; onClick: () => void }) {
  return (
    <button type="button" className="s-option" onClick={onClick}>
      <Icon name={icon} size={18} />
      <span className="s-option-text">
        <span>{label}</span>
        {sub && <span className="t-dim">{sub}</span>}
      </span>
      <Icon name="chevronRight" size={16} />
    </button>
  );
}

// Rollover is a setting, not a way to move money, so it's a switch.
function RolloverSwitch({ on, envelope, onChange }: { on: boolean; envelope: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" role="switch" aria-checked={on} className="s-option" onClick={() => onChange(!on)} data-testid="rollover">
      <Icon name="repeat" size={18} />
      <span className="s-option-text">
        <span>{t('Roll overspending into next month')}</span>
        {envelope && (
          <span className="t-dim">
            {on ? t('On: what goes over carries into next month here') : t('Off: what goes over comes out of next month’s To budget')}
          </span>
        )}
      </span>
      <span className={cx('s-switch', on && 's-switch-on')} aria-hidden="true">
        <span />
      </span>
    </button>
  );
}

// An overspent category's cover, from the best source, in one tap. The full
// cover screen is one more tap away for other sources or a split.
function QuickCover({ category, month, need, onClose }: { category: CategoryEntity; month: string; need: number; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormat();
  const showError = useShowError();
  const { recordBudget } = useChanges();
  const [busy, setBusy] = useState(false);
  const { data: { list: all, grouped: groups } = { list: [], grouped: [] } } = useCategories();
  const categories = useMemo(() => all.filter(c => !c.is_income), [all]);
  const { balances, ready } = useBalances(month, categories);
  const billsDue = useBillsDue(month);
  const groupName = (id: string) => groups.find(g => g.id === id)?.name ?? '';
  const setAside = useMemo(() => setAsideCategories(categories, groupName, billsDue ?? new Set()), [categories, groups, billsDue]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = categories.filter(c => !c.hidden && !groups.find(g => g.id === c.group)?.hidden);
  const best = ready && billsDue ? rankSources(category, visible, balances, setAside, t('To budget')).find(s => !setAside.has(s.id)) : undefined;
  const take = best ? Math.min(need, best.left) : 0;
  const money = (n: number) => format(n, 'financial');

  async function cover() {
    if (!best || take <= 0) return;
    setBusy(true);
    try {
      const { changes } = (await send('budgetier/run' as never, {
        name: 'budget/cover-overspending',
        args: { month, to: category.id, from: best.id, amount: take, currencyCode: format.currency.code },
      } as never)) as { changes: Cell[] };
      recordBudget(changes, {
        label: t('Cover {{name}}', { name: category.name }),
        done:
          take < need
            ? t('Covered {{amount}} of {{name}} from {{from}}.', { amount: money(take), name: category.name, from: best.name })
            : t('Covered {{name}} from {{from}}.', { name: category.name, from: best.name }),
        source: 'cover',
        month,
      });
      haptic('confirm');
      onClose();
    } catch (e) {
      showError(t('Couldn’t cover {{name}}. Nothing was moved.', { name: category.name }), e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {best && take > 0 && (
        <span className="t-dim">
          {best.id === TO_BUDGET
            ? t('To budget has money that isn’t budgeted yet.')
            : take < need
              ? t('{{name}} has the most to spare, but only {{amount}}.', { name: best.name, amount: money(best.left) })
              : t('{{name}} has the most to spare.', { name: best.name })}
        </span>
      )}
      {best && take > 0 && (
        <Button block variant="primary" busy={busy} onClick={() => void cover()} data-testid="quick-cover">
          {t('Cover {{amount}} from {{name}}', { amount: money(take), name: best.name })}
        </Button>
      )}
      <Button
        block
        variant={best && take > 0 ? 'ghost' : 'secondary'}
        disabled={busy}
        onClick={() => {
          onClose();
          navigate('/budget/cover', { state: { month, ids: [category.id] } satisfies CoverState });
        }}
      >
        {best && take > 0 ? t('Choose other sources') : t('Cover overspending…')}
      </Button>
    </>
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
  // Budgeting a goal that needs at least what went over covers that too, so
  // the sheet offers that one step instead of two that take the same money.
  const goalCovers = budgetType === 'envelope' && !category.is_income && balance < 0 && !!goal && !goal.long && goalNeed(goal, budgeted) >= -balance;
  const carryover = !!useSheetValue(b.catCarryover(category.id) as never);
  const isEnvelopeIncome = category.is_income && budgetType === 'envelope';
  const envelope = budgetType === 'envelope';
  const [view, setView] = useState<'main' | 'edit' | 'move' | 'options'>('main');

  // Close the sheet first, then open what was picked.
  const then = (fn: () => void) => () => {
    onClose();
    fn();
  };

  if (view === 'move') {
    return (
      <Sheet title={t('Move money')} onClose={onClose} testId="category-sheet">
        <div className="s-catsheet s-catsheet-move">
          <button type="button" className="s-back-link" onClick={() => setView('main')}>
            <Icon name="chevronLeft" size={16} />
            {category.name}
          </button>
          <MoveMoney category={category} month={month} balance={balance} onDone={onClose} />
        </div>
      </Sheet>
    );
  }

  if (view === 'options') {
    return (
      <Sheet title={t('{{name}} options', { name: category.name })} onClose={onClose} testId="category-sheet">
        <CategoryOptions
          category={category}
          groupHidden={!!menus.groups.find(g => g.id === category.group)?.hidden}
          onSave={menus.saveCategory}
          onDelete={menus.deleteCategory}
          onBack={() => setView('main')}
          onDone={onClose}
        />
      </Sheet>
    );
  }

  const editing = view === 'edit';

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
            <button
              type="button"
              className={cx('s-catsheet-stat', 's-catsheet-stat-edit', editing && 's-catsheet-stat-on')}
              aria-label={t('Change budgeted amount')}
              aria-pressed={editing}
              onClick={() => setView(editing ? 'main' : 'edit')}
            >
              <span className="s-row" style={{ justifyContent: 'space-between' }}>
                <Label>{t('Budgeted')}</Label>
                {!editing && <Icon name="edit" size={13} />}
              </span>
              <Money value={budgeted} testId="sheet-budgeted" />
            </button>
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

        {editing && (
          <AmountEditor
            category={category}
            month={month}
            budgetType={budgetType}
            budgeted={budgeted}
            toBudget={toBudget}
            goalAmount={goal && !goal.long ? goal.goal : null}
            onClose={() => setView('main')}
          />
        )}

        {!editing && (!category.is_income || (!isEnvelopeIncome && goal)) && (
          <GoalCard
            category={category}
            month={month}
            budgetType={budgetType}
            goal={goal}
            budgeted={budgeted}
            balance={balance}
            available={toBudget}
            onFill={amount => {
              onClose();
              menus.fillGoal(category, amount);
            }}
            onLeave={onClose}
            overspent={goalCovers ? -balance : 0}
            onCoverOnly={() => {
              onClose();
              navigate('/budget/cover', { state: { month, ids: [category.id] } satisfies CoverState });
            }}
          />
        )}

        {!editing && !category.is_income && balance < 0 && !goalCovers && (
          <div className="s-catsheet-card s-catsheet-card-flare" data-testid="sheet-overspent">
            <span>
              {t('It’s over by')} <Money value={-balance} />.
            </span>
            {envelope && <QuickCover category={category} month={month} need={-balance} onClose={onClose} />}
          </div>
        )}

        {!editing && (
          <div className="s-catsheet-actions">
            {envelope && !category.is_income && (
              <Action
                icon="transfer"
                label={t('Move money')}
                sub={t('To another category or back to To budget')}
                onClick={() => setView('move')}
              />
            )}
            <Action
              icon="accounts"
              label={t('See transactions')}
              onClick={then(() => navigate(`/categories/${category.id}?month=${month}`))}
            />
            {!isEnvelopeIncome && (
              <RolloverSwitch
                on={carryover}
                envelope={envelope}
                onChange={flag => menus.budgetAction({ month, type: 'carryover', args: { category: category.id, flag } })}
              />
            )}
            <Action icon="settings" label={t('Rename, hide, notes and more')} onClick={() => setView('options')} />
          </div>
        )}
      </div>
    </Sheet>
  );
}
