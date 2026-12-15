// Sets the monthly goal limit: suggested from a normal month's income, worked
// out one of three ways, less some room kept for surprises; or a fixed amount.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { haptic } from '../ui/haptics';
import { Button, Header, Input, Loading, Screen, cx } from '../ui/kit';

import { ROOM_OPTIONS, normalIncome, suggestedLimit, type IncomeMethod, type LimitSettings } from './goalLimit';
import { parseAmountInput } from './goalLines';
import { useMethodText } from './GoalPlanScreen';
import { useGoalLimit } from './useGoalPlan';

export function GoalLimitScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale();
  const format = useFormat();
  const methodText = useMethodText();
  const [budgetTypePref] = useSyncedPref('budgetType');
  const info = useGoalLimit(budgetTypePref === 'tracking' ? 'tracking' : 'envelope');
  const [draft, setDraft] = useState<LimitSettings | null>(null);
  const [fixedText, setFixedText] = useState<string | null>(null);
  const header = <Header back backLabel={t('Back')} title={t('Monthly goal limit')} />;

  if (info.income == null) {
    return (
      <Screen header={header} testId="goal-limit-screen">
        <Loading />
      </Screen>
    );
  }

  const s = draft ?? info.settings;
  const set = (next: Partial<LimitSettings>) => setDraft({ ...s, ...next });
  const incomes = info.income.map(m => m.income);
  const calc = normalIncome(incomes, s.method);
  const suggested = calc.normal != null && calc.normal > 0 ? suggestedLimit(calc.normal, s.room) : null;
  const follow = s.fixed == null;
  const fixedInput = fixedText ?? (s.fixed != null ? String(s.fixed / 100) : suggested != null ? String(suggested / 100) : '');
  const typed = parseAmountInput(fixedInput);
  const limit = follow ? suggested : typed != null ? Math.round(typed * 100) : null;
  const max = Math.max(1, ...incomes);
  const whole = (cents: number) => format(cents, 'financial-no-decimals');

  async function save() {
    const next: LimitSettings = { ...s, fixed: follow ? null : limit };
    info.save(next);
    haptic('confirm');
    navigate(-1);
  }

  const methods: Array<{ value: IncomeMethod; label: string }> = [
    { value: 'median6', label: t('Median of 6 months') },
    { value: 'avg12', label: t('Average of 12, no bonuses') },
    { value: 'low3', label: t('Lowest of 3 months') },
  ];

  return (
    <Screen header={header} testId="goal-limit-screen" className="s-limit">
      <div className="s-limit-head">
        <span className="s-limit-amount" data-testid="limit-amount">
          {limit != null ? format(limit, 'financial') : t('Not set')}
        </span>
        <span className="t-dim2">
          {!follow
            ? t('A fixed limit. It stays the same when your income changes.')
            : calc.normal == null || calc.normal <= 0
              ? t('No full month of income yet.')
              : s.room > 0
                ? t('{{pct}}% of a normal month, {{normal}}. {{rest}} stays unplanned.', {
                    pct: 100 - s.room,
                    normal: whole(calc.normal),
                    rest: whole(calc.normal - (suggested ?? 0)),
                  })
                : t('A normal month, {{normal}}.', { normal: whole(calc.normal) })}
        </span>
      </div>

      {incomes.length > 0 && (
        <div className="s-limit-chart">
          <span className="s-label">{t('Income, last {{n}} full months', { n: incomes.length })}</span>
          <div className="s-limit-bars" role="img" aria-label={t('Income for each of the last {{n}} months', { n: incomes.length })}>
            {info.income.map((m, i) => (
              <div key={m.month} className="s-limit-bar-wrap" title={`${monthUtils.format(m.month, 'MMM yyyy', locale)}: ${whole(m.income)}`}>
                <div
                  className={cx('s-limit-bar', follow && calc.used[i] && 's-limit-bar-used', follow && calc.outliers[i] && 's-limit-bar-out')}
                  style={{ height: `${Math.max(2, (Math.max(0, m.income) / max) * 100)}%` }}
                />
              </div>
            ))}
            {follow && calc.normal != null && calc.normal > 0 && (
              <div className="s-limit-normal" style={{ bottom: `${(calc.normal / max) * 100}%` }} />
            )}
          </div>
          <div className="s-limit-months">
            {info.income.map(m => (
              <span key={m.month}>{monthUtils.format(m.month, 'MMMMM', locale)}</span>
            ))}
          </div>
          {follow && (
            <div className="s-limit-legend">
              <span><i className="s-limit-key s-limit-bar-used" />{t('Counted')}</span>
              {calc.outliers.some(Boolean) && (
                <span><i className="s-limit-key s-limit-bar-out" />{t('Left out, unusual')}</span>
              )}
              <span><i className="s-limit-key s-limit-key-line" />{t('Normal month')}</span>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className="s-limit-follow"
        role="switch"
        aria-checked={follow}
        onClick={() => {
          setFixedText(null);
          set({ fixed: follow ? (suggested ?? 0) : null });
        }}
        data-testid="limit-follow"
      >
        <span className="s-plan-row-text">
          <span>{t('Follow my income')}</span>
          <span className="t-dim">{t('Suggests a limit from your income each month. Off keeps a fixed amount.')}</span>
        </span>
        <span className={cx('s-switch', follow && 's-switch-on')} aria-hidden="true">
          <span />
        </span>
      </button>

      {follow ? (
        <>
          <div className="s-limit-group">
            <span className="t-dim2">{t('A normal month is')}</span>
            <div className="s-limit-options s-limit-options-3">
              {methods.map(m => (
                <button
                  key={m.value}
                  type="button"
                  className={cx('s-limit-opt', s.method === m.value && 's-limit-opt-on')}
                  aria-pressed={s.method === m.value}
                  onClick={() => set({ method: m.value })}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="s-hint">{methodText(s.method).replace(/^./, c => c.toUpperCase())}.</span>
          </div>
          <div className="s-limit-group">
            <span className="t-dim2">{t('Keep unplanned for surprises')}</span>
            <div className="s-limit-options s-limit-options-5">
              {ROOM_OPTIONS.map(r => (
                <button
                  key={r}
                  type="button"
                  className={cx('s-limit-opt s-mono', s.room === r && 's-limit-opt-on')}
                  aria-pressed={s.room === r}
                  onClick={() => set({ room: r })}
                >
                  {r}%
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="s-limit-group">
          <label className="t-dim2" htmlFor="goal-limit-fixed">
            {t('Limit each month')}
          </label>
          <Input
            id="goal-limit-fixed"
            inputMode="decimal"
            className="s-goal-input s-limit-fixed"
            value={fixedInput}
            onChange={e => setFixedText(e.target.value)}
            data-testid="limit-fixed"
          />
        </div>
      )}

      <div className="s-limit-save">
        <Button variant="primary" block onClick={save} disabled={limit == null && !follow} data-testid="limit-save">
          {limit != null ? t('Use {{amount}}', { amount: format(limit, 'financial') }) : t('Save')}
        </Button>
      </div>
    </Screen>
  );
}
