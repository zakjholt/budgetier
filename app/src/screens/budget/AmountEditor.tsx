// Changes a category's budgeted amount right in its sheet. The amount is
// typed with normal decimals, a few likely amounts are one tap away, and on
// an envelope budget the editor says what the change does to To budget. When
// To budget can't cover a raise, Done takes the rest from the category with
// the most to spare, so the month doesn't end up over-budgeted by surprise;
// keeping it over-budgeted is the second choice. Every change lands in Recent
// changes with one Undo.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { amountToInteger, currencyToAmount, integerToAmount } from '@actual-app/core/shared/util';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';

import { engineCall, type AppBudgetAction } from '../../changes/actions';
import { useChanges } from '../../changes/ChangesProvider';
import type { Cell } from '../../changes/model';
import { serial } from '../../changes/serial';
import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Button, Label, cx } from '../../ui/kit';

import { rankSources, setAsideCategories, TO_BUDGET, useBalances, useBillsDue } from './coverSources';
import type { BudgetType } from './useBudgetMenus';

/** Typed text as integer cents, or null when it isn't a number. */
export function parseAmount(text: string): number | null {
  if (text.trim() === '') return 0;
  const parsed = currencyToAmount(text);
  if (parsed == null || Number.isNaN(parsed)) return null;
  return amountToInteger(parsed);
}

/**
 * What a new amount does to To budget: how much more it takes, and how much
 * of that To budget can't cover. A lower amount gives money back.
 */
export function raiseShortfall(budgeted: number, next: number, toBudget: number) {
  const more = next - budgeted;
  const short = more > 0 ? Math.max(0, more - Math.max(0, toBudget)) : 0;
  return { more, short };
}

/** The amount an action would set for one category, worked out by Actual without changing anything. */
async function previewAmount(action: AppBudgetAction, category: string): Promise<number | null> {
  const call = engineCall(action);
  if (!call) return null;
  const { changes } = await serial(async () => (await send('budgetier/preview' as never, call as never)) as { changes: Cell[] });
  const cell = changes.find(c => c.column === 'amount' && c.category === category);
  return cell ? Number(cell.after ?? 0) : null;
}

export function AmountEditor({
  category,
  month,
  budgetType,
  budgeted,
  toBudget,
  goalAmount,
  onClose,
}: {
  category: CategoryEntity;
  month: string;
  budgetType: BudgetType;
  budgeted: number;
  toBudget: number;
  /** What the category's goal asks for this month, when it has one. */
  goalAmount?: number | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const locale = useLocale();
  const showError = useShowError();
  const { applyNow } = useChanges();
  const envelope = budgetType === 'envelope';
  const [text, setText] = useState(budgeted === 0 ? '' : String(integerToAmount(budgeted)));
  const [busy, setBusy] = useState(false);
  // Keep Done above the phone's keyboard once it opens.
  const foot = useRef<HTMLDivElement>(null);
  const keepInView = () => setTimeout(() => foot.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' }), 300);
  const next = parseAmount(text);
  const money = (n: number) => format(n, 'financial');

  // Last month's amount and the usual (3 month average), from Actual's own handlers.
  const [quick, setQuick] = useState<{ last: number | null; usual: number | null }>({ last: null, usual: null });
  useEffect(() => {
    let cancelled = false;
    // One after the other: each preview captures what the engine writes.
    void (async () => {
      const last = await previewAmount({ month, type: 'copy-single-last', args: { category: category.id } }, category.id);
      const usual = await previewAmount({ month, type: 'set-single-3-avg', args: { category: category.id } }, category.id);
      if (!cancelled) setQuick({ last: last ?? budgeted, usual: usual ?? budgeted });
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
    // Worked out once, when the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category.id, month]);

  // The category with the most to spare, for a raise To budget can't cover.
  const { data: { list: all, grouped: groups } = { list: [], grouped: [] } } = useCategories();
  const categories = useMemo(() => (envelope ? all.filter(c => !c.is_income) : []), [all, envelope]);
  const { balances, ready } = useBalances(month, categories);
  const billsDue = useBillsDue(month);
  const groupName = (id: string) => groups.find(g => g.id === id)?.name ?? '';
  const setAside = useMemo(() => setAsideCategories(categories, groupName, billsDue ?? new Set()), [categories, groups, billsDue]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = categories.filter(c => !c.hidden && !groups.find(g => g.id === c.group)?.hidden);

  const { more, short } = envelope && next != null ? raiseShortfall(budgeted, next, toBudget) : { more: 0, short: 0 };
  // Until balances and bills due are read, the giver isn't known yet.
  const choosing = short > 0 && (!ready || billsDue == null);
  const giver =
    short > 0 && !choosing
      ? rankSources(category, visible, balances, setAside, t('To budget')).find(s => s.id !== TO_BUDGET && !setAside.has(s.id) && s.left >= short)
      : undefined;

  // Enter saves like Done, once the category to take from is known.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!entered || choosing || busy) return;
    setEntered(false);
    void save(giver);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entered, choosing]);

  async function save(from?: { id: string; name: string }) {
    if (next == null) return;
    if (next === budgeted && !from) {
      onClose();
      return;
    }
    const amount = money(next);
    const actions: AppBudgetAction[] = [{ month, type: 'budget-amount', args: { category: category.id, amount: next } }];
    if (from) {
      // The source gives the part To budget can't, so To budget ends where it was.
      actions.push({ month, type: 'transfer-category', args: { amount: short, from: from.id, to: TO_BUDGET, currencyCode: format.currency.code } });
    }
    setBusy(true);
    try {
      await applyNow(actions, {
        label: from
          ? t('Set {{name}} to {{amount}}, {{short}} from {{from}}', { name: category.name, amount, short: money(short), from: from.name })
          : t('Set {{name}} to {{amount}}', { name: category.name, amount }),
        done: from
          ? t('{{name}} budget is now {{amount}}, with {{short}} from {{from}}.', { name: category.name, amount, short: money(short), from: from.name })
          : t('{{name}} budget is now {{amount}}.', { name: category.name, amount }),
        source: 'category-menu',
        month,
      });
      haptic('confirm');
      onClose();
    } catch (e) {
      showError(t('Couldn’t change {{name}}’s budget. Nothing changed.', { name: category.name }), e);
    } finally {
      setBusy(false);
    }
  }

  const otherMonth = month !== monthUtils.currentMonth();
  const chips: Array<{ key: string; label: string; value: number | null | undefined }> = [
    { key: 'last', label: t('Last month'), value: quick.last },
    { key: 'usual', label: t('3 month average'), value: quick.usual },
    ...(goalAmount != null ? [{ key: 'goal', label: t('Goal'), value: goalAmount }] : []),
  ];

  return (
    <div className="s-amount-edit" data-testid="amount-editor">
      <label className="s-amount-edit-field">
        <Label>
          {otherMonth
            ? t('Budgeted for {{month}}', { month: monthUtils.format(month, 'MMMM yyyy', locale) })
            : t('Budgeted for {{month}}', { month: monthUtils.format(month, 'MMMM', locale) })}
        </Label>
        <input
          className={cx('s-input', 's-amount-edit-input', next == null && 's-input-bad')}
          inputMode="decimal"
          placeholder="0.00"
          autoFocus
          value={text}
          data-testid="amount-input"
          onChange={e => setText(e.target.value)}
          onFocus={e => {
            e.target.select();
            keepInView();
          }}
          onKeyUp={e => {
            if (e.key === 'Enter') setEntered(true);
          }}
        />
      </label>

      <div className="s-amount-edit-chips" role="group" aria-label={t('Quick amounts')}>
        {chips.map(c => (
          <button
            key={c.key}
            type="button"
            className={cx('s-amount-chip', c.value != null && next === c.value && 's-amount-chip-on')}
            aria-pressed={c.value != null && next === c.value}
            disabled={c.value == null}
            onClick={() => c.value != null && setText(String(integerToAmount(c.value)))}
          >
            <span>{c.label}</span>
            <span className="s-mono t-dim">{c.value == null ? '…' : money(c.value)}</span>
          </button>
        ))}
      </div>

      {next == null && <p className="s-amount-edit-note t-flare">{t('That isn’t an amount.')}</p>}
      {envelope && next != null && short === 0 && more > 0 && (
        <p className="s-amount-edit-note">
          {t('Takes {{more}} from To budget, which goes from {{from}} to {{to}}.', { more: money(more), from: money(toBudget), to: money(toBudget - more) })}
        </p>
      )}
      {envelope && next != null && more < 0 && (
        <p className="s-amount-edit-note">
          {t('Gives {{less}} back to To budget, which goes to {{to}}.', { less: money(-more), to: money(toBudget - more) })}
        </p>
      )}
      {short > 0 && (
        <div className="s-catsheet-card s-catsheet-card-flare" data-testid="amount-short">
          <span>
            {toBudget > 0
              ? t('To budget has {{has}}, so the other {{short}} needs to come from somewhere.', { has: money(toBudget), short: money(short) })
              : t('To budget has nothing left, so {{short}} needs to come from somewhere.', { short: money(short) })}{' '}
            {giver
              ? t('Done takes it from {{name}}, which has {{left}}.', { name: giver.name, left: money(giver.left) })
              : !choosing && t('No category has that much to spare, so Done leaves the month over-budgeted.')}
          </span>
          {giver && (
            <Button block variant="ghost" disabled={busy} onClick={() => void save()} data-testid="amount-keep-over">
              {t('Keep it over-budgeted instead')}
            </Button>
          )}
        </div>
      )}

      <div className="s-amount-edit-foot" ref={foot}>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t('Cancel')}
        </Button>
        <Button variant="primary" busy={busy} disabled={next == null || choosing} onClick={() => void save(giver)} data-testid="amount-done">
          {giver ? t('Done, {{short}} from {{name}}', { short: money(short), name: giver.name }) : t('Done')}
        </Button>
      </div>
    </div>
  );
}
