// Every category's goals on one screen, in the order Actual fills them, under
// a monthly limit for goals. A line marks where a normal month's money runs
// out, so goals that overcommit the budget show before the month does.
import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button as AriaButton, GridList, GridListItem, type ItemDropTarget } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { errorText, useShowError } from '../ui/errors';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/icons';
import { Button, Empty, Header, Label, Loading, Screen, cx } from '../ui/kit';
import { Sheet } from '../ui/Sheet';
import { useListDnd } from '../ui/Reorderable';

import { fillFromLeft, priorityChanges, splitPlan, waterline, type IncomeMethod, type WaterRow } from './goalLimit';
import { GoalLinesError } from './automationGoals';
import type { NoteGoal } from './goalLines';
import { goalsFromAutomations, latestGoalsNote, writeGoalsNote } from './goalStore';
import { AmountInput, useSentence } from './GoalsScreen';
import { setGoalPriorities } from './movePriority';
import { noteWithAmount, quickGoal, type QuickForm } from './quickAmount';
import { monthValues } from '../assistant/tools';
import { useGoalFill } from './useGoalFill';
import { useGoalLimit, useGoalPlan } from './useGoalPlan';

export function useMethodText() {
  const { t } = useTranslation();
  return (method: IncomeMethod) =>
    ({
      median6: t('the median of the last 6 months'),
      avg12: t('the average of the last 12 months, leaving out unusual months'),
      low3: t('the lowest of the last 3 months'),
    })[method];
}

export function GoalPlanScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale();
  const format = useFormat();
  const [params] = useSearchParams();
  const month = params.get('month') ?? monthUtils.currentMonth();
  const [budgetTypePref] = useSyncedPref('budgetType');
  const budgetType = budgetTypePref === 'tracking' ? 'tracking' : 'envelope';
  const sentence = useSentence();
  const methodText = useMethodText();
  const limitInfo = useGoalLimit(budgetType);
  const plan = useGoalPlan(month, limitInfo.normal, sentence);
  const showError = useShowError();
  const money = (cents: number) => format(cents, 'financial');
  const whole = (cents: number) => format(cents, 'financial-no-decimals');
  // The row whose amount is being changed in place.
  const [quick, setQuick] = useState<{ row: WaterRow; goal: NoteGoal & { form: QuickForm } } | null>(null);
  const [showNone, setShowNone] = useState(false);
  const goalFill = useGoalFill(budgetType);
  // What's budgeted now, so the fill button offers what it can do: fill the
  // empty goal categories, or once none is empty, refill them all.
  const [budgetedNow, setBudgetedNow] = useState<Map<string, number> | null>(null);
  const goalIds = [...new Set([...plan.rows.map(r => r.categoryId), ...plan.remainders.map(r => r.categoryId)])].join(',');
  useEffect(() => {
    let live = true;
    monthValues(budgetType, month)
      .then(v => live && setBudgetedNow(v))
      .catch(() => live && setBudgetedNow(null));
    return () => {
      live = false;
    };
  }, [budgetType, month, goalIds, goalFill.fill]);

  const header = <Header back backLabel={t('Back')} title={t('Goals')} />;
  if (plan.error !== undefined && plan.rows.length === 0 && plan.others.length === 0) {
    return (
      <Screen header={header} testId="goal-plan">
        <Empty icon="budget" title={t('Couldn’t work out your goals')}>
          {t('Go back and open Goals again to try once more.')} {errorText(plan.error)}
        </Empty>
      </Screen>
    );
  }
  if (plan.loading || limitInfo.income == null) {
    return (
      <Screen header={header} testId="goal-plan">
        <Loading />
      </Screen>
    );
  }

  const limit = limitInfo.limit;
  const split = splitPlan(plan.rows, plan.order);
  const line = waterline(split.main, limit ?? Number.MAX_SAFE_INTEGER, plan.order);
  const leftover = fillFromLeft(split.leftover, limit != null ? limit - line.total : Number.MAX_SAFE_INTEGER, plan.order);
  const open = (id: string, fresh = false) => navigate(`/categories/${id}/goals?month=${month}${fresh ? '&new=1' : ''}`);
  const editAmount = (row: WaterRow) => {
    const goal = quickGoal(row.goals ?? []);
    if (!goal) return open(row.categoryId);
    haptic('tap');
    setQuick({ row, goal });
  };
  // The bar runs to whichever is bigger, the goals or the limit: green for
  // goals that fit, orange for the part past the limit, a tick at the limit.
  const scale = Math.max(line.total, limit ?? 0, 1);
  const fits = Math.min(line.total, limit ?? 0) / scale;
  const past = Math.max(0, line.total - (limit ?? 0)) / scale;
  const used = limit ? Math.round((line.total / limit) * 100) : 0;

  let hint: ReactNode;
  if (limitInfo.settings.fixed != null) hint = t('A limit you set. It stays the same when your income changes.');
  else if (limitInfo.normal == null || limitInfo.normal <= 0) hint = t('No full month of income yet, so there is nothing to suggest a limit from.');
  else
    hint =
      limitInfo.settings.room > 0
        ? t('Suggested from income: {{pct}}% of a normal month. Your normal month is {{normal}}, {{how}}.', {
            pct: 100 - limitInfo.settings.room,
            normal: whole(limitInfo.normal),
            how: methodText(limitInfo.settings.method),
          })
        : t('Suggested from income: a normal month, {{normal}}, {{how}}.', {
            normal: whole(limitInfo.normal),
            how: methodText(limitInfo.settings.method),
          });

  // Sections of the list, each its own drag list: goals with no number at
  // the top, then every numbered goal in order. The limit line can split the
  // numbered goals. Refills Actual fills last come after them.
  const segments: Segment[] = [];
  line.rows.forEach((row, i) => {
    const prev = segments[segments.length - 1];
    const kind: Segment['kind'] = row.priority === 0 ? 'top' : 'main';
    const newKind = !prev || prev.kind !== kind;
    const lineHere = limit != null && i === line.lineAt;
    if (newKind || lineHere) {
      segments.push({
        key: `${kind}:${i}`,
        kind,
        title: !newKind ? null : kind === 'top' ? t('Filled first') : t('In priority order'),
        lineBefore: lineHere && row.state === 'out',
        rows: [],
      });
    }
    segments[segments.length - 1].rows.push(row);
    if (lineHere && row.state === 'partial') segments.push({ key: `line:${i}`, kind: 'main', title: null, lineBefore: true, rows: [] });
  });
  if (leftover.length > 0) {
    segments.push({
      key: 'leftover',
      kind: 'leftover',
      title: t('Gets what’s left under the limit'),
      lineBefore: false,
      rows: leftover,
    });
  }
  // Every goal in the order Actual fills them, and the numbered ones alone.
  const ordered = [...line.rows, ...leftover];
  const numbered = ordered.filter(r => r.priority > 0);
  const shared = numbered.some((r, i) => i > 0 && numbered[i - 1].priority === r.priority);
  const move = (rowKey: string, segment: Segment, target: ItemDropTarget) => {
    // The numbered goal after `key`, leaving out the one being moved.
    const after = (key: string) => {
      const rest = numbered.filter(r => r.key !== rowKey);
      const at = rest.findIndex(r => r.key === key);
      if (at >= 0) return rest[at + 1]?.key ?? null;
      // `key` is the goal being moved: it stays where it is.
      const own = numbered.findIndex(r => r.key === key);
      return own >= 0 ? (numbered.slice(own + 1)[0]?.key ?? null) : null;
    };
    let beforeKey: string | null;
    const key = String(target.key);
    if (key === '__end__') {
      const last = segment.rows[segment.rows.length - 1];
      beforeKey = last ? after(last.key) : null;
    } else if (target.dropPosition === 'before' && key !== rowKey) {
      beforeKey = key;
    } else {
      beforeKey = after(key);
    }
    const changes = priorityChanges(ordered, rowKey, segment.kind === 'top' ? { top: true } : { top: false, beforeKey });
    if (!changes.length) return;
    haptic('confirm');
    setGoalPriorities(changes).catch(e => showError(t('Couldn’t finish changing the order of your goals. Check them before you try again.'), e));
  };

  const changeLimit = () => navigate(`/goals/limit?month=${month}`);
  // No goal category is empty, so a fill would change nothing: offer the refill instead.
  const refill = budgetedNow != null && goalIds !== '' && goalIds.split(',').every(id => (budgetedNow.get(`budget-${id}`) ?? 0) !== 0);

  return (
    <Screen header={header} testId="goal-plan" className="s-plan">
      <div className="s-plan-month">
        <Label>{monthUtils.format(month, 'MMMM yyyy', locale)}</Label>
      </div>

      <div className="s-plan-card" data-testid="goal-limit-card">
        <div className="s-plan-card-top">
          <span className="t-dim2">{t('Monthly goal limit')}</span>
          <button type="button" className="s-plan-limit" onClick={changeLimit} aria-label={t('Change the monthly goal limit')} data-testid="goal-limit">
            <span>{limit != null ? money(limit) : t('Not set')}</span>
            <Icon name="edit" size={16} className="t-dim" />
          </button>
        </div>
        {limit != null && (
          <>
            <div className="s-plan-meter" role="img" aria-label={t('Goals add up to {{used}}% of the limit', { used })} data-testid="goal-meter">
              <div className="s-plan-meter-fill" style={{ width: `${fits * 100}%` }} />
              {past > 0 && <div className="s-plan-meter-past" style={{ left: `${fits * 100}%`, width: `${past * 100}%` }} />}
              {past > 0 && <div className="s-plan-meter-tick" style={{ left: `${fits * 100}%` }} />}
            </div>
            <div className="s-plan-card-sum">
              {line.over > 0 ? (
                <span className="t-flare" data-testid="goal-over">
                  {t('{{amount}} over the limit', { amount: money(line.over) })}
                </span>
              ) : (
                <span className="t-volt" data-testid="goal-under">
                  {t('{{amount}} left under the limit', { amount: money(limit - line.total) })}
                </span>
              )}
              <span className="t-dim2">{t('Goals add up to {{amount}}', { amount: money(line.total) })}</span>
            </div>
          </>
        )}
        <div className="s-plan-card-hint">
          <span>{hint}</span>
          <button type="button" className="s-link" onClick={changeLimit}>
            {t('Change')}
          </button>
        </div>
      </div>

      {line.rows.length === 0 && leftover.length === 0 ? (
        <Empty icon="budget" title={t('No goals yet')}>
          {t('Add a goal to a category, and it shows here with the others.')}
        </Empty>
      ) : (
        <>
          <p className="s-plan-intro">
            {t('Goals fill in this order, and a normal month runs out at the line.')}
          </p>
          <div data-testid="goal-plan-list">
            {segments.map(seg => (
              <Fragment key={seg.key}>
                {seg.lineBefore && limit != null && <LimitLine limit={limit} short={line.short} over={money(line.over)} />}
                {seg.title && <div className="s-plan-prio">{seg.title}</div>}
                <GoalList segment={seg} money={money} known={limit != null} onOpen={open} onEditAmount={editAmount} onMove={move} />
              </Fragment>
            ))}
          </div>
          {shared && (
            <p className="s-hint s-plan-shared" data-testid="goal-plan-shared">
              {t('Goals that share a number are filled in category order. Move any goal and each one gets its own number, in this same order.')}
            </p>
          )}
        </>
      )}

      {(() => {
        const listed = plan.others.filter(o => o.kind !== 'none');
        const none = plan.others.filter(o => o.kind === 'none');
        const row = (o: (typeof plan.others)[number]) => (
          <button key={`${o.id}:${o.kind}`} type="button" className="s-plan-row" onClick={() => open(o.id, o.kind === 'none')} data-testid="goal-plan-other">
            <span className="s-plan-row-text">
              <span>{o.name}</span>
              <span className="t-dim">
                {o.kind === 'long' ? t('A long-term balance, not a monthly amount') : o.kind === 'remainder' ? t('Gets whatever is left over') : t('No goal yet')}
              </span>
            </span>
            {o.kind === 'none' && <span className="t-volt s-plan-add">{t('Add')}</span>}
          </button>
        );
        return (
          <>
            {listed.length > 0 && (
              <>
                <div className="s-plan-prio">{t('Not in the monthly total')}</div>
                {listed.map(row)}
              </>
            )}
            {none.length > 0 &&
              (showNone ? (
                <>
                  <div className="s-plan-prio">{t('No goal yet')}</div>
                  {none.map(row)}
                </>
              ) : (
                <button type="button" className="s-plan-row" onClick={() => setShowNone(true)} data-testid="goal-plan-none">
                  <span className="s-plan-row-text">
                    <span>{none.length === 1 ? t('1 category has no goal') : t('{{count}} categories have no goal', { count: none.length })}</span>
                  </span>
                  <span className="t-volt s-plan-add">{t('Add')}</span>
                </button>
              ))}
          </>
        );
      })()}
      <p className="s-hint s-plan-foot">{t('Tap an amount to change it. Press and hold a goal to drag it to a new place in the order.')}</p>
      {(line.rows.length > 0 || leftover.length > 0) && (
        <div className="s-plan-fill">
          {refill ? (
            <>
              <Button variant="primary" block onClick={() => void goalFill.fill(month, 'all', 'goals')} data-testid="goal-plan-refill">
                {t('Refill {{month}} from goals', { month: monthUtils.format(month, 'MMMM', locale) })}
              </Button>
              <span className="s-hint">
                {limit != null
                  ? t('Every goal category has an amount already. This replaces them, in this order, up to your {{limit}} limit.', { limit: money(limit) })
                  : t('Every goal category has an amount already. This replaces them, in this order.')}
              </span>
            </>
          ) : (
            <>
              <Button variant="primary" block onClick={() => void goalFill.fill(month, 'empty', 'goals')} data-testid="goal-plan-fill">
                {t('Fill {{month}} from goals', { month: monthUtils.format(month, 'MMMM', locale) })}
              </Button>
              <span className="s-hint">
                {limit != null
                  ? t('Fills categories with nothing budgeted yet, in this order, up to your {{limit}} limit.', { limit: money(limit) })
                  : t('Fills categories with nothing budgeted yet, in this order.')}
              </span>
            </>
          )}
        </div>
      )}
      {quick && (
        <QuickAmountSheet
          key={quick.row.key}
          row={quick.row}
          goal={quick.goal}
          onClose={() => setQuick(null)}
          onMore={() => {
            setQuick(null);
            open(quick.row.categoryId);
          }}
        />
      )}
    </Screen>
  );
}

type Segment = {
  key: string;
  kind: 'top' | 'main' | 'leftover';
  title: string | null;
  lineBefore: boolean;
  rows: WaterRow[];
};

const GOAL_TYPE = 'application/x-budgetier-goal';

function GoalList({
  segment,
  money,
  known,
  onOpen,
  onEditAmount,
  onMove,
}: {
  segment: Segment;
  money: (n: number) => string;
  known: boolean;
  onOpen: (categoryId: string) => void;
  onEditAmount: (row: WaterRow) => void;
  onMove: (rowKey: string, segment: Segment, target: ItemDropTarget) => void;
}) {
  const { t } = useTranslation();
  const { dragAndDropHooks } = useListDnd({
    type: GOAL_TYPE,
    getId: key => segment.rows.find(r => r.key === key)?.key,
    onMove: (id, target) => onMove(id, segment, target),
  });
  if (segment.rows.length === 0) return null;
  return (
    <GridList
      aria-label={segment.title ?? t('Goals')}
      items={segment.rows}
      dragAndDropHooks={dragAndDropHooks}
      onAction={key => {
        const row = segment.rows.find(r => r.key === key);
        if (row) onOpen(row.categoryId);
      }}
      className="s-reorder-list"
    >
      {(row: WaterRow) =>
        segment.kind === 'leftover' ? (
          <LeftoverRow row={row} money={money} known={known} onEditAmount={onEditAmount} />
        ) : (
          <PlanRow row={row} money={money} onEditAmount={onEditAmount} />
        )
      }
    </GridList>
  );
}

function Grip({ name }: { name: string }) {
  const { t } = useTranslation();
  return (
    <AriaButton slot="drag" className="s-reorder-grip s-plan-grip" aria-label={t('Drag {{name}}', { name })}>
      <Icon name="grip" size={16} />
    </AriaButton>
  );
}

/** The goal's priority number, as it is written in the notes. */
function Num({ priority, short }: { priority: number; short?: boolean }) {
  const { t } = useTranslation();
  if (priority <= 0) return null;
  return (
    <span className={cx('s-plan-num', short && 's-plan-num-short')} aria-label={t('Priority {{n}}', { n: priority })} data-testid="goal-plan-num">
      {priority}
    </span>
  );
}

/**
 * The amount at the end of a row. When one goal line with one amount stands
 * behind the row, tapping it changes that amount right here; otherwise it is
 * plain text and the row opens the full editor.
 */
function Amount({ row, className, children, onEditAmount }: { row: WaterRow; className?: string; children: ReactNode; onEditAmount: (row: WaterRow) => void }) {
  const { t } = useTranslation();
  if (!quickGoal(row.goals ?? [])) return <span className={cx('s-plan-amt', className)}>{children}</span>;
  return (
    <AriaButton
      className={cx('s-plan-amt', 's-plan-amt-edit', className)}
      aria-label={t('Change the amount for {{name}}', { name: row.name })}
      onPress={() => onEditAmount(row)}
      data-testid="goal-plan-amount"
    >
      {children}
    </AriaButton>
  );
}

function PlanRow({ row, money, onEditAmount }: { row: WaterRow; money: (n: number) => string; onEditAmount: (row: WaterRow) => void }) {
  const { t } = useTranslation();
  const short = row.state !== 'in';
  return (
    <GridListItem
      id={row.key}
      textValue={row.name}
      className={cx('s-plan-row', row.state === 'out' && 's-plan-row-out')}
      data-testid="goal-plan-row"
      data-state={row.state}
    >
      <Grip name={row.name} />
      <Num priority={row.priority} short={row.state === 'out'} />
      <span className="s-plan-row-text">
        <span>{row.name}</span>
        {row.detail && <span className="t-dim">{row.detail}</span>}
      </span>
      <Amount row={row} className={short ? 't-flare' : undefined} onEditAmount={onEditAmount}>
        {row.state === 'partial'
          ? t('{{got}} of {{amount}}', { got: money(row.got), amount: money(row.amount) })
          : row.state === 'out'
            ? t('0 of {{amount}}', { amount: money(row.amount) })
            : money(row.amount)}
      </Amount>
    </GridListItem>
  );
}

function LeftoverRow({
  row,
  money,
  known,
  onEditAmount,
}: {
  row: WaterRow;
  money: (n: number) => string;
  known: boolean;
  onEditAmount: (row: WaterRow) => void;
}) {
  const { t } = useTranslation();
  return (
    <GridListItem id={row.key} textValue={row.name} className="s-plan-row" data-testid="goal-plan-leftover" data-state={row.state}>
      <Grip name={row.name} />
      <Num priority={row.priority} />
      <span className="s-plan-row-text">
        <span>{row.name}</span>
        <span className="t-dim">
          {!known
            ? t('Needs {{amount}} to reach its cap', { amount: money(row.amount) })
            : row.state === 'in'
              ? t('Reaches its cap this month')
              : t('Gets {{got}} of the {{amount}} it needs to reach its cap', { got: money(row.got), amount: money(row.amount) })}
        </span>
      </span>
      <Amount row={row} onEditAmount={onEditAmount}>
        {money(known ? row.got : row.amount)}
      </Amount>
    </GridListItem>
  );
}

/**
 * Where a normal month runs out: one strong line with the limit on a tag at
 * the start, and how many goals fall short, and by how much, at the end.
 */
function LimitLine({ limit, short, over }: { limit: number; short: number; over: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <div className="s-waterline" data-testid="goal-plan-line">
      <span className="s-waterline-tag s-waterline-limit">{t('Limit {{amount}}', { amount: format(limit, 'financial-no-decimals') })}</span>
      {short > 0 && (
        <span className="s-waterline-tag s-waterline-short" data-testid="goal-plan-short">
          <span aria-hidden="true">{t('{{count}} short · {{amount}}', { count: short, amount: over })}</span>
          <span className="s-sr-only">
            {short === 1
              ? t('1 goal below is {{amount}} short in a normal month', { amount: over })
              : t('{{count}} goals are {{amount}} short in a normal month', { count: short, amount: over })}
          </span>
        </span>
      )}
    </div>
  );
}

/**
 * Changes one goal's amount in place: the goal reads as a sentence with the
 * amount to type in, and saving rewrites only that goal's line, in Actual's
 * own template language.
 */
function QuickAmountSheet({
  row,
  goal,
  onClose,
  onMore,
}: {
  row: WaterRow;
  goal: NoteGoal & { form: QuickForm };
  onClose: () => void;
  onMore: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const format = useFormat();
  const money = (n: number) => format(Math.round(n * 100), 'financial');
  const [amount, setAmount] = useState<number | null>(goal.form.amount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { form } = goal;
  const valid = amount != null && amount > 0;
  const unchanged = amount === form.amount;

  const input = <AmountInput value={form.amount} label={t('Amount')} onChange={setAmount} autoFocus testId="goal-quick-input" />;
  let sentence: ReactNode;
  switch (form.kind) {
    case 'monthly':
      sentence = (
        <>
          {t('Set aside')} {input} {t('every month')}
        </>
      );
      break;
    case 'upTo':
      sentence = (
        <>
          {t('Top it up to')} {input} {form.hold ? t('each month, keeping anything above it') : t('each month')}
        </>
      );
      break;
    case 'build':
      sentence = (
        <>
          {t('Put')} {input}{' '}
          {form.hold
            ? t('in every month until it reaches {{target}}, keeping anything above it', { target: money(form.target) })
            : t('in every month until it reaches {{target}}', { target: money(form.target) })}
        </>
      );
      break;
    case 'by': {
      const when = monthUtils.format(form.month, 'MMMM yyyy', locale);
      sentence = (
        <>
          {t('Save')} {input} {form.yearly ? t('by {{month}}, then again every year', { month: when }) : t('by {{month}}', { month: when })}
        </>
      );
      break;
    }
  }

  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (!valid || busy) return;
    if (unchanged) return onClose();
    setBusy(true);
    setError(null);
    try {
      const fromAutomations = goalsFromAutomations(await categorySettings(row.categoryId));
      const current = await latestGoalsNote(row.categoryId, fromAutomations);
      const next = noteWithAmount(current, goal, amount);
      if (next == null) {
        setError(t('This goal changed since the list was shown. Close this and try again.'));
        return;
      }
      await writeGoalsNote(row.categoryId, fromAutomations, next);
      haptic('confirm');
      onClose();
    } catch (err) {
      if (err instanceof GoalLinesError) setError(t("Actual can't use this goal: {{lines}}", { lines: err.lines.join(', ') }));
      else setError(t('Couldn’t save this goal: {{error}}', { error: errorText(err) || t('unknown error') }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={row.name} onClose={onClose} testId="goal-quick">
      <form className="s-goal-quick" onSubmit={e => void save(e)}>
        <p className="s-goal-sentence">{sentence}</p>
        {!valid && <span className="s-error">{t('Type an amount above zero.')}</span>}
        {error && (
          <span className="s-error" role="alert" data-testid="goal-quick-error">
            {error}
          </span>
        )}
        <Button type="submit" variant="primary" block busy={busy} disabled={!valid} data-testid="goal-quick-save">
          {t('Save')}
        </Button>
        <Button variant="ghost" block onClick={onMore} data-testid="goal-quick-more">
          {t('More options')}
        </Button>
      </form>
    </Sheet>
  );
}

/** A category's goal settings, read fresh: where its goals are kept can change on another device. */
async function categorySettings(categoryId: string) {
  const { data } = (await aqlQuery(q('categories').filter({ id: categoryId }).select(['template_settings']))) as {
    data: Array<{ template_settings?: { source?: string } | string | null }>;
  };
  return data[0];
}
