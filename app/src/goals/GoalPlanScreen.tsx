// Every category's goals on one screen, in the order Actual fills them, under
// a monthly limit for goals. A line marks where a normal month's money runs
// out, so goals that overcommit the budget show before the month does.
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { Icon } from '../ui/icons';
import { Empty, Header, Label, Loading, Screen, cx } from '../ui/kit';

import { fillFromLeft, splitPlan, waterline, type IncomeMethod, type WaterRow } from './goalLimit';
import { useSentence } from './GoalsScreen';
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
  const split = splitPlan(plan.rows);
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

  const priorityLabel = (p: number) => (p === 0 ? t('No priority · always filled, even past the limit') : t('Priority {{n}}', { n: p }));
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
          <p className="s-plan-intro">{t('Goals are filled in this order, the same order Actual uses. A normal month runs out at the line.')}</p>
          <div data-testid="goal-plan-list">
            {line.rows.map((row, i) => {
              const newPriority = i === 0 || line.rows[i - 1].priority !== row.priority;
              const lineBefore = limit != null && i === line.lineAt && row.state === 'out';
              const lineAfter = limit != null && i === line.lineAt && row.state === 'partial';
              return (
                <Fragment key={row.key}>
                  {newPriority && <div className="s-plan-prio">{priorityLabel(row.priority)}</div>}
                  {lineBefore && <LimitLine limit={limit} />}
                  <PlanRow row={row} money={money} onOpen={() => open(row.categoryId)} />
                  {lineAfter && <LimitLine limit={limit} />}
                </Fragment>
              );
            })}
          </div>
          {leftover.length > 0 && (
            <div data-testid="goal-plan-leftovers">
              <div className="s-plan-prio">{t('Fills with what is left · up to its cap')}</div>
              {leftover.map(row => (
                <LeftoverRow key={row.key} row={row} money={money} known={limit != null} onOpen={() => open(row.categoryId)} />
              ))}
              <p className="s-hint s-plan-leftover-hint">
                {t('Refills at your last priority get whatever the goals above leave, so they are not counted against the limit.')}
              </p>
            </div>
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
      <p className="s-hint s-plan-foot">{t("Tap a goal to change its amount or priority. Goals stay as lines in each category's notes, so desktop Actual uses them too.")}</p>
    </Screen>
  );
}

function PlanRow({ row, money, onOpen }: { row: WaterRow; money: (n: number) => string; onOpen: () => void }) {
  const { t } = useTranslation();
  const short = row.state !== 'in';
  return (
    <button type="button" className={cx('s-plan-row', row.state === 'out' && 's-plan-row-out')} onClick={onOpen} data-testid="goal-plan-row" data-state={row.state}>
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
    </button>
  );
}

function LeftoverRow({ row, money, known, onOpen }: { row: WaterRow; money: (n: number) => string; known: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="s-plan-row" onClick={onOpen} data-testid="goal-plan-leftover" data-state={row.state}>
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
    </button>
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
