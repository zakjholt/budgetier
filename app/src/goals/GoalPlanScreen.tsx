// Every category's goals on one screen, in the order Actual fills them, under
// a monthly limit for goals. A line marks where a normal month's money runs
// out, so goals that overcommit the budget show before the month does.
import { Fragment, type ReactNode } from 'react';
import { Button as AriaButton, GridList, GridListItem, type ItemDropTarget } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { haptic } from '../ui/haptics';
import { Icon } from '../ui/icons';
import { Empty, Header, Label, Loading, Screen, cx } from '../ui/kit';
import { useListDnd } from '../ui/Reorderable';

import { fillFromLeft, priorityChanges, splitPlan, waterline, type IncomeMethod, type WaterRow } from './goalLimit';
import { useSentence } from './GoalsScreen';
import { setGoalPriorities } from './movePriority';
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
  const money = (cents: number) => format(cents, 'financial');
  const whole = (cents: number) => format(cents, 'financial-no-decimals');

  const header = <Header back backLabel={t('Back')} title={t('Goals')} />;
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
  const open = (id: string) => navigate(`/categories/${id}/goals?month=${month}`);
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
        title: !newKind ? null : kind === 'top' ? t('Top priority · always filled, even past the limit') : t('In priority order'),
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
      title: t('Fills with what is left · up to its cap'),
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
    void setGoalPriorities(changes);
  };

  const changeLimit = () => navigate(`/goals/limit?month=${month}`);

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
              <span className="t-dim2">{t('Goals add up to {{amount}}', { amount: whole(line.total) })}</span>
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
            {t('Goals are filled in this order, the same order Actual uses: lowest number first. A normal month runs out at the line.')}
          </p>
          <div data-testid="goal-plan-list">
            {segments.map(seg => (
              <Fragment key={seg.key}>
                {seg.lineBefore && limit != null && <LimitLine limit={limit} />}
                {seg.title && <div className="s-plan-prio">{seg.title}</div>}
                <GoalList segment={seg} money={money} known={limit != null} onOpen={open} onMove={move} />
              </Fragment>
            ))}
          </div>
          {shared && (
            <p className="s-hint s-plan-shared" data-testid="goal-plan-shared">
              {t('Goals that share a number are filled in category order. Move any goal and each one gets its own number, in this same order.')}
            </p>
          )}
          {leftover.length > 0 && (
            <p className="s-hint s-plan-leftover-hint">
              {t('Refills at the end of the list get whatever the goals above leave, so they are not counted against the limit.')}
            </p>
          )}
        </>
      )}

      {plan.others.length > 0 && (
        <>
          <div className="s-plan-prio">{t('Not in the monthly total')}</div>
          {plan.others.map(o => (
            <button key={`${o.id}:${o.kind}`} type="button" className="s-plan-row" onClick={() => open(o.id)} data-testid="goal-plan-other">
              <span className="s-plan-row-text">
                <span>{o.name}</span>
                <span className="t-dim">
                  {o.kind === 'long' ? t('A long-term balance, not a monthly amount') : o.kind === 'remainder' ? t('Gets whatever is left over') : t('No goal yet')}
                </span>
              </span>
              {o.kind === 'none' && <span className="t-volt s-plan-add">{t('Add')}</span>}
            </button>
          ))}
        </>
      )}
      <p className="s-hint s-plan-foot">{t("Tap a goal to change it. Press and hold a goal, then drag it to where it should be filled. Goals stay as lines in each category's notes, so desktop Actual uses them too.")}</p>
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
  onMove,
}: {
  segment: Segment;
  money: (n: number) => string;
  known: boolean;
  onOpen: (categoryId: string) => void;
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
        segment.kind === 'leftover' ? <LeftoverRow row={row} money={money} known={known} /> : <PlanRow row={row} money={money} />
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
function Num({ priority }: { priority: number }) {
  const { t } = useTranslation();
  if (priority <= 0) return null;
  return (
    <span className="s-plan-num" aria-label={t('Priority {{n}}', { n: priority })} data-testid="goal-plan-num">
      {priority}
    </span>
  );
}

function PlanRow({ row, money }: { row: WaterRow; money: (n: number) => string }) {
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
      <Num priority={row.priority} />
      <span className="s-plan-row-text">
        <span>{row.name}</span>
        {row.detail && <span className="t-dim">{row.detail}</span>}
      </span>
      <span className={cx('s-plan-amt', short && 't-flare')}>
        {row.state === 'partial'
          ? t('{{got}} of {{amount}}', { got: money(row.got), amount: money(row.amount) })
          : row.state === 'out'
            ? t('0 of {{amount}}', { amount: money(row.amount) })
            : money(row.amount)}
      </span>
    </GridListItem>
  );
}

function LeftoverRow({ row, money, known }: { row: WaterRow; money: (n: number) => string; known: boolean }) {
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
      <span className="s-plan-amt">{money(known ? row.got : row.amount)}</span>
    </GridListItem>
  );
}

function LimitLine({ limit }: { limit: number }) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <div className="s-plan-line" data-testid="goal-plan-line">
      <span className="s-mono">{t('LIMIT {{amount}}', { amount: format(limit, 'financial-no-decimals') })}</span>
      <span>{t("Goals below don't fit a normal month")}</span>
    </div>
  );
}
