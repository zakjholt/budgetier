// The next-step card at the top of the budget: one thing to do this month,
// in the order the month runs. Fill the new month, sort new charges into
// categories, take back money budgeted past what you have, cover what went
// over, then give any money left a job. When
// nothing is left to do it says so. The month's other tools sit behind
// "Month tools", and tapping To budget shows how that number adds up.
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useOverspentCategories } from '@actual-app/web/src/hooks/useOverspentCategories';
import { useQuery } from '@actual-app/web/src/hooks/useQuery';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { useTransactions } from '@actual-app/web/src/hooks/useTransactions';
import { pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { uncategorizedTransactions } from '@actual-app/web/src/queries';
import { useDispatch } from '@actual-app/web/src/redux';
import { envelopeBudget, trackingBudget } from '@actual-app/web/src/spreadsheet/bindings';

import { useChanges } from '../../changes/ChangesProvider';
import { Button, Label, Money, cx } from '../../ui/kit';
import { ActionSheet, Sheet, type SheetAction } from '../../ui/Sheet';
import { CategoryPicker } from '../transaction/CategoryPicker';

import type { CoverState } from './CoverScreen';
import { GetStartedCard, useGetStarted } from './GetStarted';
import type { BudgetType, useBudgetMenus } from './useBudgetMenus';

type Menus = ReturnType<typeof useBudgetMenus>;

export type StepKind = 'overbudgeted' | 'fill' | 'categorize' | 'cover' | 'leftover' | 'done';

// Whether anything was budgeted or spent before this month. Until the answer
// is in, assume there was, so an older budget never loses its tools.
function useHasHistory(month: string, budgetType: BudgetType) {
  const first = monthUtils.firstDayOfMonth(month);
  const monthNumber = Number(month.replace('-', ''));
  const table = budgetType === 'envelope' ? 'zero_budgets' : 'reflect_budgets';
  const earlierTx = useQuery<{ id: string }>(() => q('transactions').filter({ date: { $lt: first } }).select(['id']).limit(1), [first]);
  const earlierBudget = useQuery<{ id: string }>(
    () => q(table).filter({ month: { $lt: monthNumber }, amount: { $ne: 0 } }).select(['id']).limit(1),
    [table, monthNumber],
  );
  if (earlierTx.isLoading || earlierBudget.isLoading || earlierTx.error || earlierBudget.error) return true;
  return (earlierTx.data?.length ?? 0) > 0 || (earlierBudget.data?.length ?? 0) > 0;
}

// Which step the month is on. Exported for tests.
export function pickStep({
  budgetType,
  toBudget,
  budgeted,
  uncategorized,
  overspent,
}: {
  budgetType: BudgetType;
  toBudget: number;
  budgeted: number;
  uncategorized: number;
  overspent: number;
}): StepKind {
  if (budgeted === 0) return 'fill';
  if (uncategorized > 0) return 'categorize';
  if (budgetType === 'envelope' && toBudget < 0) return 'overbudgeted';
  if (overspent > 0) return 'cover';
  if (budgetType === 'envelope' && toBudget > 0) return 'leftover';
  return 'done';
}

function Card({
  kind,
  tone,
  kicker,
  children,
  actions,
  onTools,
}: {
  kind: StepKind;
  tone: 'volt' | 'flare' | 'plain';
  kicker: string;
  children: ReactNode;
  actions?: ReactNode;
  onTools: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className={cx('s-next', `s-next-${tone}`)} data-testid="next-step" data-step={kind} aria-label={kicker}>
      <div className="s-next-head">
        <Label>{kicker}</Label>
        <button type="button" className="s-next-tools" onClick={onTools} data-testid="month-tools">
          {t('Month tools')}
        </button>
      </div>
      <p className="s-next-text">{children}</p>
      {actions && <div className="s-next-actions">{actions}</div>}
    </section>
  );
}

export function NextStep({ month, budgetType, menus }: { month: string; budgetType: BudgetType; menus: Menus }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const locale = useLocale();
  const format = useFormat();
  const changes = useChanges();
  const [tools, setTools] = useState(false);
  const [assign, setAssign] = useState(false);

  const envToBudget = useSheetValue<'envelope-budget', 'to-budget'>(envelopeBudget.toBudget) ?? 0;
  const envBudgeted = useSheetValue<'envelope-budget', 'total-budgeted'>(envelopeBudget.totalBudgeted) ?? 0;
  const trkBudgeted = useSheetValue<'tracking-budget', 'total-budgeted'>(trackingBudget.totalBudgetedExpense) ?? 0;
  const toBudget = budgetType === 'envelope' ? envToBudget : 0;
  const budgeted = budgetType === 'envelope' ? envBudgeted : trkBudgeted;

  // Charges up to the end of this month: a past month doesn't count charges
  // that came in after it.
  const query = useMemo(
    () => uncategorizedTransactions().filter({ date: { $lte: monthUtils.lastDayOfMonth(month) } }).select('*'),
    [month],
  );
  const { transactions: uncategorized, isPending } = useTransactions({ query, options: { pageSize: 1000 } });
  const { categories: overspent } = useOverspentCategories({ month });

  const name = monthUtils.format(month, 'MMMM', locale);
  const nextName = monthUtils.format(monthUtils.addMonths(month, 1), 'MMMM', locale);
  const money = (cents: number) => format(cents, 'financial');
  const hasGoals = menus.goalsEnabled && menus.categories.some(c => !!c.goal_def);

  const start = useGetStarted({ budgetType, toBudget, budgeted });
  const hasHistory = useHasHistory(month, budgetType);

  const step = pickStep({
    budgetType,
    toBudget,
    budgeted,
    uncategorized: isPending ? 0 : uncategorized.length,
    overspent: overspent.length,
  });
  const openTools = () => setTools(true);

  // Every change here shows what it will do first, and is kept in Recent changes.
  const preview = (type: string, args: Record<string, unknown> | undefined, title: string, label: string, done: string) =>
    void changes.runBudgetAction({ month, type, args }, { title, label, done, source: 'next-step', budgetType });
  const fill = (type: 'apply-goal-template' | 'copy-last', message: string) =>
    type === 'copy-last'
      ? preview(type, undefined, t("Copy last month's budget into {{month}}?", { month: name }), t("Copy last month's budget · {{month}}", { month: name }), message)
      : void menus.goalFill.fill(month, 'empty', 'next-step');
  const goalLimit = menus.goalFill.limit;

  const coverOverspent = () =>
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
        );

  let card: ReactNode;
  if (start.loading) {
    // Wait to know whether Get started shows, so the card doesn't flicker.
    card = null;
  } else if (start.step) {
    card = (
      <GetStartedCard
        step={start.step}
        month={month}
        toBudget={toBudget}
        budgetDone={start.budgetDone}
        setPhase={start.setPhase}
        onTools={openTools}
      />
    );
  } else if (step === 'overbudgeted') {
    card = (
      <Card
        kind={step}
        tone="flare"
        kicker={t('Budgeted too much')}
        onTools={openTools}
        actions={
          <Button variant="primary" block onClick={() => menus.openCoverOverbudgeted(toBudget)} data-testid="next-cover">
            {t('Cover it')}
          </Button>
        }
      >
        {t('You budgeted {{amount}} more than you have. Take it back from a category that can spare it.', { amount: money(-toBudget) })}
      </Card>
    );
  } else if (step === 'fill') {
    card = (
      <Card
        kind={step}
        tone="volt"
        kicker={t('New month')}
        onTools={openTools}
        actions={
          <>
            {hasGoals ? (
              <Button variant="primary" block onClick={() => fill('apply-goal-template', t('Filled {{month}} from your goals.', { month: name }))} data-testid="next-fill">
                {t('Fill from goals')}
              </Button>
            ) : !hasHistory ? (
              // A budget's first month has no last month to copy.
              <Button variant="primary" block onClick={() => navigate('/budget/assign', { state: { month } })} data-testid="next-give-job">
                {t('Give it a job')}
              </Button>
            ) : (
              <Button variant="primary" block onClick={() => fill('copy-last', t("Copied last month's budget into {{month}}.", { month: name }))} data-testid="next-fill">
                {t("Copy last month's budget")}
              </Button>
            )}
            {(hasGoals || hasHistory) && (
              <Button variant="ghost" block onClick={openTools}>
                {t('Other ways to fill it')}
              </Button>
            )}
          </>
        }
      >
        {budgetType === 'envelope' && toBudget > 0
          ? t('Nothing is budgeted for {{month}} yet. Give your {{amount}} a job.', { month: name, amount: money(toBudget) })
          : t('Nothing is budgeted for {{month}} yet.', { month: name })}{' '}
        {hasGoals
          ? goalLimit != null
            ? t('Your goals fill each category in order, up to your {{limit}} monthly limit, and you can change any amount after.', { limit: money(goalLimit) })
            : t('Your goals fill each category in order, and you can change any amount after.')
          : null}
      </Card>
    );
  } else if (step === 'categorize') {
    const total = uncategorized.reduce((sum, tx) => sum + (tx.amount ?? 0), 0);
    card = (
      <Card
        kind={step}
        tone="flare"
        kicker={t('Sort new charges')}
        onTools={openTools}
        actions={
          <>
            <Button
              variant="primary"
              block
              onClick={() => {
                // Go straight into the first one; Save moves on to the next.
                const ids = [...new Set(uncategorized.map(tx => tx.parent_id ?? tx.id))];
                if (ids.length) navigate(`/transactions/${ids[0]}`, { state: { queue: { ids } } });
                else navigate('/categories/uncategorized');
              }}
              data-testid="categorize"
            >
              {t('Categorize')}
            </Button>
            {/* Sorting first is best, but not required: what went over can be covered now. */}
            {budgetType === 'envelope' && overspent.length > 0 && (
              <Button variant="ghost" block onClick={coverOverspent} data-testid="next-cover-also">
                {overspent.length === 1
                  ? t('Cover {{name}}, which went over', { name: overspent[0].name })
                  : t('Cover {{count}} categories that went over', { count: overspent.length })}
              </Button>
            )}
          </>
        }
      >
        {t('{{count}} transactions need a category', { count: uncategorized.length })} ({money(total)}).{' '}
        {t('Sorting them shows what each category really spent.')}
      </Card>
    );
  } else if (step === 'cover') {
    const text =
      overspent.length === 1
        ? t('{{name}} went over. Move money in from a category that has some left.', { name: overspent[0].name })
        : t('{{count}} categories went over. Move money in from categories that have some left.', { count: overspent.length });
    card = (
      <Card
        kind={step}
        tone="flare"
        kicker={t('Fix what went over')}
        onTools={openTools}
        actions={
          <Button
            variant="primary"
            block
            data-testid="next-cover"
            onClick={coverOverspent}
          >
            {budgetType === 'envelope' ? t('Cover') : t('View them')}
          </Button>
        }
      >
        {budgetType === 'envelope' ? text : t('{{count}} categories went over their budget.', { count: overspent.length })}
      </Card>
    );
  } else if (step === 'leftover') {
    card = (
      <Card
        kind={step}
        tone="volt"
        kicker={t('Money without a job')}
        onTools={openTools}
        actions={
          <>
            <Button variant="primary" block onClick={() => setAssign(true)} data-testid="next-assign">
              {t('Put it in a category')}
            </Button>
            <Button
              variant="ghost"
              block
              data-testid="next-hold"
              onClick={() =>
                preview(
                  'hold',
                  { amount: toBudget },
                  t('Hold {{amount}} for {{month}}?', { amount: money(toBudget), month: nextName }),
                  t('Hold for {{month}}', { month: nextName }),
                  t('Held {{amount}} for {{month}}.', { amount: money(toBudget), month: nextName }),
                )
              }
            >
              {t('Hold it for {{month}}', { month: nextName })}
            </Button>
          </>
        }
      >
        {t('{{amount}} has no job yet. Put it in a category, or hold it so it starts {{month}}’s budget.', {
          amount: money(toBudget),
          month: nextName,
        })}
      </Card>
    );
  } else {
    card = (
      <Card kind={step} tone="plain" kicker={t('All set')} onTools={openTools}>
        {budgetType === 'envelope'
          ? t('{{month}} is on track. Every dollar has a job, every charge has a category and nothing is over.', { month: name })
          : t('{{month}} is on track. Every charge has a category and nothing is over.', { month: name })}
      </Card>
    );
  }

  return (
    <>
      {card}
      {tools && <MonthTools month={month} budgetType={budgetType} menus={menus} hasGoals={hasGoals} hasHistory={hasHistory} onClose={() => setTools(false)} />}
      {assign && (
        <CategoryPicker
          groups={menus.groups}
          showHidden={menus.showHidden}
          month={month}
          amount={toBudget}
          onClose={() => setAssign(false)}
          onSelect={id => {
            setAssign(false);
            if (!id) return;
            const cat = menus.categories.find(c => c.id === id);
            preview(
              'transfer-available',
              { amount: toBudget, category: id },
              t('Move {{amount}} to {{name}}?', { amount: money(toBudget), name: cat?.name ?? '' }),
              t('Move to {{name}}', { name: cat?.name ?? '' }),
              t('Moved {{amount}} to {{name}}.', { amount: money(toBudget), name: cat?.name ?? '' }),
            );
          }}
        />
      )}
    </>
  );
}

// Everything else you can do to the whole month, grouped by when you'd use it.
function MonthTools({
  month,
  budgetType,
  menus,
  hasGoals,
  hasHistory,
  onClose,
}: {
  month: string;
  budgetType: BudgetType;
  menus: Menus;
  hasGoals: boolean;
  /** Anything budgeted or spent before this month: copy and averages need it. */
  hasHistory: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const changes = useChanges();
  const name = monthUtils.format(month, 'MMMM', locale);
  const held = useSheetValue<'envelope-budget', 'buffered-selected'>(envelopeBudget.forNextMonth) ?? 0;

  // Each tool shows its changes first. Checking goals changes nothing, so it runs straight away.
  const run = (type: Parameters<Menus['budgetAction']>[0]['type'], message: string, label?: string, danger?: boolean) => () => {
    onClose();
    if (type === 'check-templates') {
      menus.budgetAction({ month, type } as Parameters<Menus['budgetAction']>[0]);
      return;
    }
    const tool = label ?? message;
    void changes.runBudgetAction(
      { month, type },
      { title: t('{{tool}}?', { tool }), label: t('{{tool}} · {{month}}', { tool, month: name }), done: message, source: 'month-tools', budgetType, danger },
    );
  };

  const actions: SheetAction[] = [];
  if (hasGoals) {
    // Budgetier's own fill: goals in order, up to the monthly limit.
    const goalFill = (mode: 'empty' | 'all') => () => {
      onClose();
      void menus.goalFill.fill(month, mode, 'month-tools');
    };
    actions.push({ key: 'goals', label: t('Fill from goals'), icon: 'budget', onSelect: goalFill('empty') });
    actions.push({ key: 'overwrite', label: t('Refill everything from goals'), icon: 'repeat', onSelect: goalFill('all') });
  }
  // Copy and the averages need an earlier month to work from.
  if (hasHistory) actions.push(
    { key: 'copy', label: t("Copy last month's budget"), icon: 'copy', onSelect: run('copy-last', t("Copied last month's budget into {{month}}.", { month: name }), t("Copy last month's budget")) },
    { key: 'avg3', label: t('Use the 3 month average'), icon: 'calendar', onSelect: run('set-3-avg', t('Set {{month}} to the 3 month average.', { month: name }), t('Use the 3 month average')) },
    { key: 'avg6', label: t('Use the 6 month average'), icon: 'calendar', onSelect: run('set-6-avg', t('Set {{month}} to the 6 month average.', { month: name }), t('Use the 6 month average')) },
    { key: 'avg12', label: t('Use the 12 month average'), icon: 'calendar', onSelect: run('set-12-avg', t('Set {{month}} to the 12 month average.', { month: name }), t('Use the 12 month average')) },
  );
  actions.push(
    { key: 'zero', label: t('Set every budget to zero'), icon: 'undo', danger: true, onSelect: run('set-zero', t('Set every budget in {{month}} to zero.', { month: name }), t('Set every budget to zero'), true) },
  );
  if (budgetType === 'envelope' && held !== 0) {
    actions.push({ key: 'reset-hold', label: t('Release the money held for next month'), icon: 'transfer', onSelect: run('reset-hold', t('Released the money held for next month.'), t('Release the money held for next month')) });
  }
  if (hasGoals) {
    actions.push(
      { key: 'cleanup', label: t('End of month cleanup'), icon: 'check', onSelect: run('cleanup-goal-template', t('Ran the end of month cleanup for {{month}}.', { month: name }), t('End of month cleanup')) },
      { key: 'check', label: t('Check goals for problems'), icon: 'alert', onSelect: run('check-templates', t('Checked your goals.')) },
    );
  }
  actions.push({
    key: 'notes',
    label: t('Notes for {{month}}', { month: name }),
    icon: 'note',
    onSelect: () => {
      onClose();
      menus.openMonthNotes();
    },
  });

  return <ActionSheet title={t('{{month}} tools', { month: name })} actions={actions} onClose={onClose} testId="month-tools-sheet" />;
}

// How To budget (or Saved, for a tracking budget) is worked out.
export function BudgetMath({ month, budgetType, onClose }: { month: string; budgetType: BudgetType; onClose: () => void }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const name = monthUtils.format(month, 'MMMM', locale);
  const prevName = monthUtils.format(monthUtils.subMonths(month, 1), 'MMMM', locale);
  const nextName = monthUtils.format(monthUtils.addMonths(month, 1), 'MMMM', locale);

  const available = useSheetValue<'envelope-budget', 'available-funds'>(envelopeBudget.incomeAvailable) ?? 0;
  const lastOver = useSheetValue<'envelope-budget', 'last-month-overspent'>(envelopeBudget.lastMonthOverspent) ?? 0;
  const envBudgeted = useSheetValue<'envelope-budget', 'total-budgeted'>(envelopeBudget.totalBudgeted) ?? 0;
  const held = useSheetValue<'envelope-budget', 'buffered-selected'>(envelopeBudget.forNextMonth) ?? 0;
  const toBudget = useSheetValue<'envelope-budget', 'to-budget'>(envelopeBudget.toBudget) ?? 0;

  const income = useSheetValue<'tracking-budget', 'total-income'>(trackingBudget.totalIncome) ?? 0;
  const incomeExpected = useSheetValue<'tracking-budget', 'total-budget-income'>(trackingBudget.totalBudgetedIncome) ?? 0;
  const spent = useSheetValue<'tracking-budget', 'total-spent'>(trackingBudget.totalSpent) ?? 0;
  const trkBudgeted = useSheetValue<'tracking-budget', 'total-budgeted'>(trackingBudget.totalBudgetedExpense) ?? 0;
  const saved = useSheetValue<'tracking-budget', 'real-saved'>(trackingBudget.totalSaved) ?? 0;

  const rows: Array<{ label: string; value: number; testId: string }> =
    budgetType === 'envelope'
      ? [
          { label: t('Money you have to budget'), value: available, testId: 'math-available' },
          { label: t('Overspent in {{month}}', { month: prevName }), value: lastOver, testId: 'math-overspent' },
          { label: t('Budgeted in {{month}}', { month: name }), value: envBudgeted, testId: 'math-budgeted' },
          { label: t('Held for {{month}}', { month: nextName }), value: -held, testId: 'math-held' },
        ]
      : [
          { label: t('Income received'), value: income, testId: 'math-income' },
          { label: t('Income expected'), value: incomeExpected, testId: 'math-expected' },
          { label: t('Spent'), value: spent, testId: 'math-spent' },
          { label: t('Budgeted to spend'), value: -trkBudgeted, testId: 'math-budgeted' },
        ];

  return (
    <Sheet title={budgetType === 'envelope' ? t('How To budget adds up') : t('How Saved adds up')} onClose={onClose} testId="budget-math">
      <div className="s-math">
        {rows.map(r => (
          <div key={r.testId} className="s-math-row">
            <span>{r.label}</span>
            <Money value={r.value} testId={r.testId} />
          </div>
        ))}
        <div className="s-math-row s-math-total">
          <span>{budgetType === 'envelope' ? (toBudget < 0 ? t('Overbudgeted') : t('To budget')) : t('Saved')}</span>
          <Money value={budgetType === 'envelope' ? toBudget : saved} tone={(budgetType === 'envelope' ? toBudget : saved) < 0 ? 'flare' : 'volt'} testId="math-total" />
        </div>
        {budgetType === 'tracking' && <p className="s-hint">{t('Saved is the income received minus what was spent.')}</p>}
      </div>
    </Sheet>
  );
}
