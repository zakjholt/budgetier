// Moves money between this category and another, or To budget, as a second
// step of the category sheet. Out of the category, the list starts with the
// categories that went over; into it, with the same sources Cover suggests
// (savings, savings goals and bills due stay out of the suggestions but can
// be searched). The picked row shows what both sides end at before you move.
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { integerToAmount } from '@actual-app/core/shared/util';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';

import type { AppBudgetAction } from '../../changes/actions';
import { useChanges } from '../../changes/ChangesProvider';
import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Button, Input, Label, Money, Segmented, cx, toneFor } from '../../ui/kit';

import { parseAmount } from './AmountEditor';
import { rankSources, rankTargets, setAsideCategories, TO_BUDGET, useBalances, useBillsDue, type Source } from './coverSources';

const SUGGESTED = 4;

export type MoveDirection = 'out' | 'in';

/** The budget action that moves `amount` between `self` and `other`. */
export function moveAction(month: string, dir: MoveDirection, self: string, other: string, amount: number, currencyCode: string): AppBudgetAction {
  if (dir === 'in' && other === TO_BUDGET) return { month, type: 'transfer-available', args: { amount, category: self } };
  const [from, to] = dir === 'out' ? [self, other] : [other, self];
  return { month, type: 'transfer-category', args: { amount, from, to, currencyCode } };
}

/** The amount to start with: nothing when moving out (so it never reads as
 *  emptying the category before anything is picked), what's over when moving in. */
export function startAmount(dir: MoveDirection, balance: number) {
  return dir === 'out' ? 0 : Math.max(0, -balance);
}

/**
 * The amount once a row is picked, unless the person typed their own: moving
 * out to a category that went over, just what it needs (if this one has it);
 * to anything else, nothing, so the person says how much; moving in from a
 * source, no more than the source has.
 */
export function amountForPick(dir: MoveDirection, balance: number, pick: Source) {
  if (dir === 'out') {
    const has = Math.max(0, balance);
    return pick.left < 0 ? (has > 0 ? Math.min(-pick.left, has) : -pick.left) : 0;
  }
  const need = Math.max(0, -balance);
  return need > 0 ? Math.min(need, pick.left) : 0;
}

/** The first `n` choices, with To budget always among them. */
export function withToBudget(options: Source[], n: number): Source[] {
  const first = options.slice(0, n);
  if (first.some(s => s.id === TO_BUDGET)) return first;
  const toBudget = options.find(s => s.id === TO_BUDGET);
  return toBudget ? [...first.slice(0, n - 1), toBudget] : first;
}

export function MoveMoney({
  category,
  month,
  balance,
  onDone,
}: {
  category: CategoryEntity;
  month: string;
  balance: number;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const showError = useShowError();
  const { applyNow } = useChanges();
  const money = (n: number) => format(n, 'financial');

  const { data: { list: all, grouped: groups } = { list: [], grouped: [] } } = useCategories();
  const categories = useMemo(() => all.filter(c => !c.is_income), [all]);
  const { balances } = useBalances(month, categories);
  const billsDue = useBillsDue(month);
  const groupName = (id: string) => groups.find(g => g.id === id)?.name ?? '';
  const setAside = useMemo(() => setAsideCategories(categories, groupName, billsDue ?? new Set()), [categories, groups, billsDue]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = categories.filter(c => !c.hidden && !groups.find(g => g.id === c.group)?.hidden);

  const [dir, setDir] = useState<MoveDirection>(balance < 0 ? 'in' : 'out');
  const [text, setText] = useState(() => {
    const a = startAmount(balance < 0 ? 'in' : 'out', balance);
    return a ? String(integerToAmount(a)) : '';
  });
  const [typed, setTyped] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const self = balances[category.id] ?? balance;
  const options: Source[] =
    dir === 'out'
      ? rankTargets(category, visible, balances, t('To budget'))
      : rankSources(category, visible, balances, setAside, t('To budget'));
  // Moving out, To budget is always one of the choices, as the row promises.
  const suggested =
    dir === 'out'
      ? withToBudget(options, SUGGESTED)
      : options.filter(s => !setAside.has(s.id)).slice(0, SUGGESTED);
  const others = options.filter(s => !suggested.includes(s));
  const q = query.trim().toLowerCase();
  const found = others.filter(s => !q || s.name.toLowerCase().includes(q) || groupName(s.group).toLowerCase().includes(q));
  const pick = options.find(s => s.id === picked) ?? null;
  const shown = searching ? [...suggested, ...found] : pick && !suggested.includes(pick) ? [...suggested, pick] : suggested;

  const amount = parseAmount(text);
  const valid = amount != null && amount > 0;
  const sign = dir === 'out' ? -1 : 1;
  const selfAfter = self + sign * (valid ? amount : 0);
  const otherAfter = pick ? pick.left - sign * (valid ? amount : 0) : 0;

  function setAmount(n: number) {
    setText(n ? String(integerToAmount(n)) : '');
  }

  function switchDir(next: MoveDirection) {
    setDir(next);
    setPicked(null);
    setTyped(false);
    setAmount(startAmount(next, self));
  }

  const amountRef = useRef<HTMLInputElement>(null);
  function choose(s: Source) {
    haptic('tick');
    setPicked(s.id);
    if (typed) return;
    const a = amountForPick(dir, self, s);
    setAmount(a);
    // Nothing to fill in: ask for the amount.
    if (!a) amountRef.current?.focus();
  }

  const subtitle = (s: Source) => {
    if (s.id === TO_BUDGET) return t('Not yet budgeted');
    if (s.left < 0) return t('Over by {{amount}}', { amount: money(-s.left) });
    if (setAside.has(s.id)) return t('{{group}}, set aside', { group: groupName(s.group) });
    return groupName(s.group);
  };

  async function move() {
    if (!pick || !valid) return;
    const from = dir === 'out' ? category.name : pick.name;
    const to = dir === 'out' ? pick.name : category.name;
    const a = money(amount);
    setBusy(true);
    try {
      const outcome = await applyNow([moveAction(month, dir, category.id, pick.id, amount, format.currency.code)], {
        label: t('Move {{amount}} from {{from}} to {{to}}', { amount: a, from, to }),
        done: t('Moved {{amount}} from {{from}} to {{to}}.', { amount: a, from, to }),
        source: 'category-menu',
        month,
      });
      if (outcome === 'applied') haptic('confirm');
      onDone();
    } catch (e) {
      showError(t('Couldn’t move the money. Nothing changed.'), e);
    } finally {
      setBusy(false);
    }
  }

  const otherOver = pick && valid && otherAfter < 0 && pick.id !== TO_BUDGET;
  const selfOver = valid && selfAfter < 0 && self >= 0;

  return (
    <div className="s-move" data-testid="move-money">
      <div className="s-move-top">
        <Segmented
          label={t('Direction')}
          value={dir}
          onChange={switchDir}
          options={[
            { value: 'out', label: t('Out of {{name}}', { name: category.name }) },
            { value: 'in', label: t('Into {{name}}', { name: category.name }) },
          ]}
        />
        <div className="s-amount-edit-field">
          <span className="s-row" style={{ justifyContent: 'space-between' }}>
            <Label>{t('Amount')}</Label>
            <span className="t-dim s-move-has">
              {self < 0 ? t('Over by {{amount}}', { amount: money(-self) }) : t('{{amount}} left', { amount: money(self) })}
            </span>
          </span>
          <input
            className={cx('s-input', 's-amount-edit-input', amount == null && 's-input-bad')}
            aria-label={t('Amount to move')}
            inputMode="decimal"
            placeholder="0.00"
            value={text}
            data-testid="move-amount"
            ref={amountRef}
            onChange={e => {
              setTyped(true);
              setText(e.target.value);
            }}
            onFocus={e => e.target.select()}
          />
        </div>
      </div>

      <div className="s-move-label">
        <Label>{dir === 'out' ? t('Move it to') : t('Take it from')}</Label>
      </div>
      <div className="s-move-list" role="radiogroup" aria-label={dir === 'out' ? t('Move it to') : t('Take it from')}>
        {shown.length === 0 && <div className="s-cover-none">{t('No other category has money left this month.')}</div>}
        {shown.map(s => {
          const on = s.id === picked;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              className={cx('s-cover-source', on && 's-cover-source-on')}
              onClick={() => choose(s)}
              data-testid={`move-${s.name}`}
            >
              <span className="s-move-radio">{on && <Icon name="check" size={12} />}</span>
              <span className="s-cover-source-text">
                <span>{s.name}</span>
                <span className="t-dim">{subtitle(s)}</span>
              </span>
              <span className="s-move-amounts">
                <Money value={s.left} tone={s.id === TO_BUDGET ? 'dim' : toneFor(s.left)} />
                {on && valid && (
                  <span className="s-mono t-dim">
                    → <Money value={otherAfter} />
                  </span>
                )}
              </span>
            </button>
          );
        })}
        {!searching && others.length > 0 && (
          <button type="button" className="s-cover-more" onClick={() => setSearching(true)}>
            <Icon name="search" size={16} />
            <span>{t('Search {{count}} more', { count: others.length })}</span>
          </button>
        )}
        {searching && (
          <div className="s-move-search">
            <Input autoFocus placeholder={t('Search categories')} aria-label={t('Search categories')} value={query} onChange={e => setQuery(e.target.value)} />
            {found.length === 0 && <div className="s-cover-none">{t('No category matches.')}</div>}
          </div>
        )}
      </div>

      <div className="s-move-foot">
        {(otherOver || selfOver) && (
          <p className="s-amount-edit-note t-flare">
            {otherOver
              ? t('{{name}} would be over by {{amount}}.', { name: pick!.name, amount: money(-otherAfter) })
              : t('{{name}} would be over by {{amount}}.', { name: category.name, amount: money(-selfAfter) })}
          </p>
        )}
        <div className="s-row" style={{ justifyContent: 'space-between' }}>
          <span className="t-dim">{t('{{name}} after', { name: category.name })}</span>
          <Money value={selfAfter} tone={toneFor(selfAfter)} testId="move-self-after" />
        </div>
        <Button variant="primary" block busy={busy} disabled={!pick || !valid} onClick={() => void move()} data-testid="move-confirm">
          {!pick
            ? dir === 'out'
              ? t('Pick where it goes')
              : t('Pick where it comes from')
            : !valid
              ? t('Type how much to move')
            : dir === 'out'
              ? t('Move {{amount}} to {{name}}', { amount: money(amount), name: pick.name })
              : t('Move {{amount}} from {{name}}', { amount: money(amount), name: pick.name })}
        </Button>
      </div>
    </div>
  );
}
