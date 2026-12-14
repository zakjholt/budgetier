// The category picker for a transaction: a few suggestions learned from
// where this payee's money went before, a search box, then every group.
// Each category shows what it has left this month, so you can see at a
// glance whether it can take the charge.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';
import type { CategoryEntity, CategoryGroupEntity } from '@actual-app/core/types/models';

import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { Icon } from '../../ui/icons';
import { Label, Money, cx } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

type Suggestion = { id: string; count: number };

const HISTORY = 12;

export function CategoryPicker({
  groups,
  showHidden,
  month,
  payeeId,
  payeeName,
  amount,
  selected,
  onSelect,
  onClose,
}: {
  groups: CategoryGroupEntity[];
  showHidden: boolean;
  month: string;
  payeeId?: string | null;
  payeeName?: string;
  amount: number;
  selected?: string | null;
  onSelect: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [suggested, setSuggested] = useState<{ items: Suggestion[]; seen: number }>({ items: [], seen: 0 });
  const [left, setLeft] = useState<Map<string, number>>(new Map());
  const [budgetType = 'envelope'] = useSyncedPref('budgetType');

  const visible = useMemo(
    () =>
      groups
        .filter(g => !g.is_income && (showHidden || !g.hidden))
        .map(g => ({ ...g, categories: (g.categories ?? []).filter(c => showHidden || !c.hidden) }))
        .filter(g => g.categories.length > 0),
    [groups, showHidden],
  );
  const income = useMemo(
    () => groups.filter(g => g.is_income).flatMap(g => (g.categories ?? []).filter(c => showHidden || !c.hidden)),
    [groups, showHidden],
  );
  const byId = useMemo(() => {
    const map = new Map<string, CategoryEntity>();
    for (const g of groups) for (const c of g.categories ?? []) map.set(c.id, c);
    return map;
  }, [groups]);

  // Where this payee's last few transactions went.
  useEffect(() => {
    if (!payeeId) return;
    let cancelled = false;
    void aqlQuery(
      q('transactions')
        .filter({ payee: payeeId, category: { $ne: null } })
        .options({ splits: 'inline' })
        .orderBy({ date: 'desc' })
        .limit(HISTORY)
        .select(['category']),
    ).then(({ data }) => {
      if (cancelled) return;
      const rows = data as Array<{ category: string }>;
      const counts = new Map<string, number>();
      for (const row of rows) counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
      const items = [...counts.entries()]
        .filter(([id]) => {
          const cat = byId.get(id);
          return cat && !cat.is_income && (showHidden || !cat.hidden);
        })
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([id, count]) => ({ id, count }));
      setSuggested({ items, seen: rows.length });
    });
    return () => {
      cancelled = true;
    };
  }, [payeeId, byId, showHidden]);

  // What each category has left this month.
  useEffect(() => {
    let cancelled = false;
    const method = budgetType === 'tracking' ? 'tracking-budget-month' : 'envelope-budget-month';
    void (send(method, { month }) as Promise<Array<{ name: string; value: number | string }>>)
      .then(cells => {
        if (cancelled) return;
        const map = new Map<string, number>();
        for (const cell of cells) {
          const match = /!leftover-(.+)$/.exec(cell.name);
          if (match) map.set(match[1], Number(cell.value) || 0);
        }
        setLeft(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [month, budgetType]);

  const needle = search.trim().toLowerCase();
  const matches = (c: CategoryEntity) => !needle || c.name.toLowerCase().includes(needle);

  const choose = (id: string | null) => {
    onSelect(id);
    onClose();
  };

  const row = (c: CategoryEntity, sub?: string, testId?: string) => {
    const remaining = left.get(c.id);
    const short = remaining != null && remaining + amount < 0;
    return (
      <button
        key={`${testId ?? 'cat'}-${c.id}`}
        type="button"
        className={cx('s-option', 's-catpick-row', c.id === selected && 's-option-selected')}
        onClick={() => choose(c.id)}
        data-testid={testId ?? `pick-${c.name}`}
      >
        <span className="s-catpick-text">
          <span className="s-catpick-name">{c.name}</span>
          {sub && <span className="s-catpick-sub">{sub}</span>}
        </span>
        {remaining != null && (
          <span className="s-catpick-left">
            <Money value={remaining} tone={short ? 'flare' : remaining > 0 ? 'volt' : undefined} />
            <span className="s-catpick-sub">{t('left')}</span>
          </span>
        )}
        {c.id === selected && <Icon name="check" size={16} />}
      </button>
    );
  };

  const suggestions = needle ? [] : suggested.items.filter(s => byId.has(s.id));

  return (
    <Sheet
      title={
        <span className="s-catpick-title">
          <span>{t('Choose a category')}</span>
          {(payeeName || amount !== 0) && (
            <span className="s-catpick-for">
              {payeeName}
              {payeeName && amount !== 0 ? ' · ' : ''}
              {amount !== 0 && <Money value={amount} />}
            </span>
          )}
        </span>
      }
      onClose={onClose}
      testId="category-picker"
    >
      <label className="s-search" style={{ margin: '0 16px 8px' }}>
        <Icon name="search" size={16} />
        <input
          type="search"
          aria-label={t('Search categories')}
          placeholder={t('Search categories')}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </label>

      {suggestions.length > 0 && (
        <div className="s-catpick-group" data-testid="category-suggestions">
          <Label className="s-catpick-head">{t('Suggested for {{payee}}', { payee: payeeName || t('this payee') })}</Label>
          {suggestions.map((s, i) =>
            row(
              byId.get(s.id)!,
              t('{{payee}} went here {{count}} of the last {{seen}} times', {
                payee: payeeName || t('This payee'),
                count: s.count,
                seen: suggested.seen,
              }),
              `suggestion-${i}`,
            ),
          )}
        </div>
      )}

      {visible.map(group => {
        const cats = group.categories.filter(matches);
        if (cats.length === 0) return null;
        return (
          <div className="s-catpick-group" key={group.id}>
            <Label className="s-catpick-head">{group.name}</Label>
            {cats.map(c => row(c))}
          </div>
        );
      })}

      {income.filter(matches).length > 0 && (
        <div className="s-catpick-group">
          <Label className="s-catpick-head">{t('Income')}</Label>
          {income.filter(matches).map(c => (
            <button key={c.id} type="button" className={cx('s-option', 's-catpick-row', c.id === selected && 's-option-selected')} onClick={() => choose(c.id)} data-testid={`pick-${c.name}`}>
              <span className="s-catpick-text">
                <span className="s-catpick-name">{c.name}</span>
              </span>
              {c.id === selected && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      )}

      {!needle && selected && (
        <div className="s-catpick-group">
          <button type="button" className="s-option s-catpick-row" onClick={() => choose(null)} data-testid="pick-none">
            <span className="s-catpick-text">
              <span className="s-catpick-name t-dim">{t('No category')}</span>
            </span>
          </button>
        </div>
      )}
    </Sheet>
  );
}
