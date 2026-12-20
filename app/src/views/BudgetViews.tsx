// Saved views on the Budget screen: a row of chips under the month, a panel
// with just a view's categories, and the sheet that makes or edits a view.
import { useMemo, useState } from 'react';
import { GridList } from 'react-aria-components';
import { useTranslation } from 'react-i18next';

import * as monthUtils from '@actual-app/core/shared/months';
import type { CategoryEntity, CategoryGroupEntity } from '@actual-app/core/types/models';

import { useLocale } from '@actual-app/web/src/hooks/useLocale';

import { Icon } from '../ui/icons';
import { Button, Empty, Field, Input, Label, Money, Segmented, cx, toneFor } from '../ui/kit';
import { ReorderRow, beforeId, useListDnd } from '../ui/Reorderable';
import { Sheet } from '../ui/Sheet';
import type { BudgetType } from '../screens/budget/useBudgetMenus';

import { useCategoryNumbers } from './useViews';
import { daysLeft, liveCategories, moveBefore, newViewId, perDay, usedPercent, viewTotals } from './views';
import type { BudgetView, CategoryNumbers, ViewShow } from './views';
import { pinViewWidget, widgetsSupported } from './widgets';

export function ViewChips({
  views,
  selected,
  onSelect,
  onNew,
}: {
  views: BudgetView[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onNew: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="s-chips s-view-chips" role="tablist" aria-label={t('Budget views')} data-testid="view-chips">
      <button
        type="button"
        role="tab"
        aria-selected={!selected}
        className={cx('s-chip', !selected && 's-chip-active')}
        onClick={() => onSelect(null)}
        data-testid="view-chip-all"
      >
        {t('All')}
      </button>
      {views.map(view => (
        <button
          key={view.id}
          type="button"
          role="tab"
          aria-selected={selected === view.id}
          className={cx('s-chip', selected === view.id && 's-chip-active')}
          onClick={() => onSelect(view.id)}
          data-testid={`view-chip-${view.name}`}
        >
          {view.name}
        </button>
      ))}
      <button type="button" className="s-chip s-chip-new" onClick={onNew} data-testid="view-new">
        <Icon name="plus" size={13} />
        {views.length === 0 ? t('New view') : t('New')}
      </button>
    </div>
  );
}

function ViewRow({
  category,
  numbers,
  show,
  days,
  onOpen,
}: {
  category: CategoryEntity;
  numbers: CategoryNumbers;
  show: ViewShow;
  days: number;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const over = numbers.balance < 0;
  const daily = perDay(numbers.balance, days);
  const amount = show === 'spent' ? numbers.spent : show === 'perDay' && daily !== null ? daily : numbers.balance;
  const pct = usedPercent(numbers);
  return (
    <button type="button" className="s-cat s-view-row" onClick={onOpen} data-testid={`view-row-${category.name}`}>
      <span className="s-cat-main">
        <span className="s-cat-name">{category.name}</span>
        <span className="s-cat-sub">
          <span>
            <Money value={numbers.budgeted} /> {t('budgeted')}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <Money value={numbers.spent} /> {t('spent')}
          </span>
          {show === 'left' && daily !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                <PerDay value={daily} />
              </span>
            </>
          )}
        </span>
        <span className="s-view-bar" aria-hidden="true">
          <span className={cx('s-view-fill', over && 's-view-fill-over')} style={{ width: `${pct}%` }} />
        </span>
      </span>
      <span className={cx('s-balance', `t-${show === 'spent' ? 'text' : toneFor(numbers.balance)}`)} data-testid="view-amount">
        <Money value={amount} />
        {show === 'perDay' && daily !== null && <span className="s-view-unit">{t('/day')}</span>}
      </span>
    </button>
  );
}

function PerDay({ value }: { value: number }) {
  const { t } = useTranslation();
  return (
    <>
      <Money value={value} /> {t('a day')}
    </>
  );
}

export function ViewPanel({
  view,
  month,
  budgetType,
  categories,
  onOpen,
  onEdit,
}: {
  view: BudgetView;
  month: string;
  budgetType: BudgetType;
  categories: CategoryEntity[];
  onOpen: (category: CategoryEntity) => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const cats = useMemo(() => liveCategories(view, categories), [view, categories]);
  const ids = useMemo(() => cats.map(c => c.id), [cats]);
  const numbers = useCategoryNumbers(budgetType, month, ids);
  const [pinNote, setPinNote] = useState<string | null>(null);
  const days = daysLeft(month);
  const isThisMonth = month === monthUtils.currentMonth();
  const totals = viewTotals(ids, id => numbers.get(id));
  const daily = isThisMonth ? perDay(totals.balance, days) : null;
  const monthName = monthUtils.format(month, 'MMMM', locale);

  if (cats.length === 0) {
    return (
      <div data-testid="view-panel">
        <Empty icon="filter" title={t('The categories in this view were deleted.')}>
          <Button icon="edit" onClick={onEdit}>
            {t('Edit view')}
          </Button>
        </Empty>
      </div>
    );
  }

  const addWidget = async () => {
    const ok = await pinViewWidget(view.id);
    setPinNote(
      ok
        ? t('Confirm on your home screen to add the widget.')
        : t('Long-press your home screen, tap Widgets, and pick Budgetier to add this view.'),
    );
  };

  return (
    <div data-testid="view-panel">
      <div className="s-totals">
        <div className="s-totals-main">
          <Label>
            {view.show === 'spent'
              ? t('{{name}} · spent in {{month}}', { name: view.name, month: monthName })
              : t('{{name}} · left in {{month}}', { name: view.name, month: monthName })}
          </Label>
          {view.show === 'spent' ? (
            <Money value={totals.spent} testId="view-total" />
          ) : (
            <Money value={totals.balance} tone={totals.balance < 0 ? 'flare' : 'volt'} testId="view-total" />
          )}
        </div>
        <div className="s-totals-side">
          <span>
            <Money value={totals.budgeted} testId="view-budgeted" /> {t('budgeted')}
          </span>
          <span>
            <Money value={totals.spent} testId="view-spent" /> {t('spent')}
          </span>
        </div>
      </div>
      {(totals.over > 0 || daily !== null) && (
        <div className={cx('s-view-note', totals.over > 0 && 't-flare')} data-testid="view-note">
          {totals.over > 0
            ? t('{{count}} over budget', { count: totals.over })
            : t('{{count}} days left', { count: days })}
          {totals.over === 0 && daily !== null && (
            <>
              {' · '}
              <PerDay value={daily} />
            </>
          )}
        </div>
      )}
      <div className="s-view-list">
        {cats.map(c => {
          const n = numbers.get(c.id);
          return n ? (
            <ViewRow key={c.id} category={c} numbers={n} show={view.show} days={isThisMonth ? days : 0} onOpen={() => onOpen(c)} />
          ) : null;
        })}
      </div>
      <div className="s-view-actions">
        <Button variant="ghost" icon="edit" onClick={onEdit} data-testid="view-edit">
          {t('Edit view')}
        </Button>
        {widgetsSupported() && (
          <Button variant="ghost" icon="device" onClick={() => void addWidget()} data-testid="view-add-widget">
            {t('Add widget')}
          </Button>
        )}
      </div>
      {pinNote && <p className="s-view-pin-note">{pinNote}</p>}
    </div>
  );
}

export function ViewEditor({
  view,
  groups,
  showHidden,
  takenNames = [],
  onSave,
  onDelete,
  onClose,
}: {
  view: BudgetView | null;
  groups: CategoryGroupEntity[];
  showHidden: boolean;
  /** Names of the other saved views, so a default name doesn't repeat one. */
  takenNames?: string[];
  onSave: (view: BudgetView) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(view?.name ?? '');
  const [picked, setPicked] = useState<string[]>(view?.categories ?? []);
  const [show, setShow] = useState<ViewShow>(view?.show ?? 'left');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tried, setTried] = useState(false);

  const shownGroups = groups
    .filter(g => !g.is_income && !g.tombstone)
    .map(g => ({
      group: g,
      categories: (g.categories ?? []).filter(
        c => !c.tombstone && (showHidden || picked.includes(c.id) || (!c.hidden && !g.hidden)),
      ),
    }))
    .filter(g => g.categories.length > 0);
  // A view keeps its own order: the order categories were picked in, changed
  // by dragging in the Order list. The budget's order isn't touched.
  const order = shownGroups.flatMap(g => g.categories.map(c => c.id));
  const kept = picked.filter(id => order.includes(id));
  const byId = new Map(shownGroups.flatMap(g => g.categories).map(c => [c.id, c]));
  const keptCategories = kept.map(id => byId.get(id)!).filter(Boolean);
  const { dragAndDropHooks } = useListDnd({
    type: 'application/x-signal-view-category',
    getId: key => (kept.includes(key) ? key : undefined),
    onMove: (id, target) => setPicked(p => moveBefore(p.filter(x => order.includes(x)), id, beforeId(keptCategories, target))),
  });
  // With no name typed, a view is named after its first pick, so the name is
  // never what stops a save. It can be changed in Edit.
  const fallback = defaultViewName(keptCategories[0]?.name, takenNames);
  const trimmed = name.trim() || fallback;
  const valid = trimmed.length > 0 && kept.length > 0;

  const toggle = (id: string) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));

  const problem = kept.length === 0 ? t('Pick at least one category to save this view.') : null;

  const save = () => {
    setTried(true);
    if (!valid) return;
    onSave({ id: view?.id ?? newViewId(), name: trimmed, categories: kept, show });
  };

  return (
    <Sheet title={view ? t('Edit view') : t('New view')} onClose={onClose} testId="view-editor">
      <div className="s-view-editor">
        <Field label={t('Name')}>
          <Input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder={fallback || t('Named after your first pick')}
            maxLength={40}
            data-testid="view-name"
          />
        </Field>
        <Field label={t('Show for each category')}>
          <Segmented<ViewShow>
            label={t('Show for each category')}
            value={show}
            onChange={setShow}
            options={[
              { value: 'left', label: t('Left') },
              { value: 'perDay', label: t('Left a day') },
              { value: 'spent', label: t('Spent') },
            ]}
          />
        </Field>
        <div className="s-view-pick-head">
          <Label>{t('Categories')}</Label>
          <span className="t-dim" data-testid="view-picked-count">
            {t('{{count}} picked', { count: kept.length })}
          </span>
        </div>
        {tried && kept.length === 0 && (
          <span className="s-error" role="alert">
            {t('Pick at least one category.')}
          </span>
        )}
        <div className="s-view-pick" role="group" aria-label={t('Categories')}>
          {shownGroups.map(({ group, categories }) => (
            <div key={group.id} className="s-view-pick-group">
              <div className="s-view-pick-group-name">{group.name}</div>
              {categories.map(c => {
                const on = picked.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={cx('s-cover-source', on && 's-cover-source-on')}
                    aria-pressed={on}
                    onClick={() => toggle(c.id)}
                    data-testid={`view-pick-${c.name}`}
                  >
                    <span className="s-cover-box">{on && <Icon name="check" size={14} />}</span>
                    <span className="s-cover-source-text">
                      <span>{c.name}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {keptCategories.length > 1 && (
          <>
            <Label>{t('Order')}</Label>
            <span className="t-dim">{t('Press and hold a category to move it. Only this view changes.')}</span>
            <GridList
              aria-label={t('Order of this view')}
              items={keptCategories}
              dragAndDropHooks={dragAndDropHooks}
              className="s-reorder-list"
              data-testid="view-order"
            >
              {(category: CategoryEntity) => (
                <ReorderRow id={category.id} name={category.name} testId={`view-order-${category.name}`} />
              )}
            </GridList>
          </>
        )}
        {view &&
          (confirmDelete ? (
            <Button variant="danger" block icon="trash" onClick={() => onDelete(view.id)} data-testid="view-delete-confirm">
              {t('Delete {{name}}', { name: view.name })}
            </Button>
          ) : (
            <Button variant="ghost" block icon="trash" onClick={() => setConfirmDelete(true)} data-testid="view-delete">
              {t('Delete view')}
            </Button>
          ))}
        <div className="s-view-editor-foot">
          {tried && problem && (
            <span className="s-error" role="alert" data-testid="view-problem">
              {problem}
            </span>
          )}
          <div className="s-view-editor-buttons">
            <Button variant="primary" block onClick={save} data-testid="view-save">
              {t('Save view')}
            </Button>
          </div>
        </div>
      </div>
    </Sheet>
  );
}

/** A new view's name when none is typed: its first category, made unique. */
export function defaultViewName(first: string | undefined, taken: string[]) {
  if (!first) return '';
  const names = new Set(taken.map(n => n.trim().toLowerCase()));
  if (!names.has(first.toLowerCase())) return first;
  for (let n = 2; ; n++) {
    const name = `${first} ${n}`;
    if (!names.has(name.toLowerCase())) return name;
  }
}
