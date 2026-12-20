// Give it a job: every spending category in one list, with what's left to
// give at the top. Amounts type like a transaction's (400 is 400.00), and
// nothing changes until Done, which saves them all as one change you can undo.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useSpreadsheet } from '@actual-app/web/src/hooks/useSpreadsheet';
import { envelopeBudget } from '@actual-app/web/src/spreadsheet/bindings';
import { useQueryClient } from '@tanstack/react-query';

import { useChanges } from '../../changes/ChangesProvider';
import { mergeCells, type Cell } from '../../changes/model';
import { useShowError } from '../../ui/errors';
import { Button, Header, Label, Money, Screen } from '../../ui/kit';
import { ActionSheet } from '../../ui/Sheet';
import { AmountField } from '../transaction/Fields';

const TO_BUDGET = 'to-budget';

export type AssignState = { month: string };

/** The category the "rest" button fills: the first one that looks like savings. Exported for tests. */
export function restTarget(categories: Array<Pick<CategoryEntity, 'id' | 'name'>>): string | null {
  return categories.find(c => /sav(e|ing)/i.test(c.name))?.id ?? null;
}

/** What's left to give once the typed amounts replace the saved ones. Exported for tests. */
export function leftToGive(toBudget: number, saved: Record<string, number>, typed: Record<string, number>): number {
  let left = toBudget;
  for (const [id, amount] of Object.entries(typed)) left -= amount - (saved[id] ?? 0);
  return left;
}

function useBudgeted(month: string, categories: CategoryEntity[]) {
  const spreadsheet = useSpreadsheet();
  const sheet = monthUtils.sheetForMonth(month);
  const [values, setValues] = useState<Record<string, number>>({});
  useEffect(() => {
    const unbind = categories.map(c =>
      spreadsheet.bind(sheet, envelopeBudget.catBudgeted(c.id), r => setValues(prev => ({ ...prev, [c.id]: (r.value as number) ?? 0 }))),
    );
    unbind.push(spreadsheet.bind(sheet, envelopeBudget.toBudget, r => setValues(prev => ({ ...prev, [TO_BUDGET]: (r.value as number) ?? 0 }))));
    return () => unbind.forEach(u => u());
  }, [categories, sheet, spreadsheet]);
  const ready = TO_BUDGET in values && categories.every(c => c.id in values);
  return { values, ready };
}

export function AssignScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const format = useFormat();
  const locale = useLocale();
  const showError = useShowError();
  const queryClient = useQueryClient();
  const { recordBudget } = useChanges();
  const month = ((location.state ?? null) as AssignState | null)?.month ?? monthUtils.currentMonth();

  const { data: { list: all, grouped } = { list: [], grouped: [] } } = useCategories();
  const categories = useMemo(() => all.filter(c => !c.is_income && !c.hidden), [all]);
  const groups = useMemo(
    () =>
      grouped
        .filter(g => !g.is_income && !g.hidden)
        .map(g => ({ ...g, categories: (g.categories ?? []).filter(c => !c.hidden) }))
        .filter(g => g.categories.length > 0),
    [grouped],
  );
  const { values: saved, ready } = useBudgeted(month, categories);
  const [typed, setTyped] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const toBudget = saved[TO_BUDGET] ?? 0;
  const amountOf = (id: string) => typed[id] ?? saved[id] ?? 0;
  const left = leftToGive(toBudget, saved, typed);
  const changed = Object.entries(typed).filter(([id, amount]) => amount !== (saved[id] ?? 0));
  const rest = restTarget(categories);
  const restName = categories.find(c => c.id === rest)?.name;
  const monthName = monthUtils.format(month, 'MMMM', locale);

  async function save() {
    if (changed.length === 0) {
      void navigate(-1);
      return;
    }
    setBusy(true);
    try {
      // Each amount is worked out by the engine first, then all of them are
      // saved together, so Undo takes them all back at once.
      const steps: Cell[][] = [];
      for (const [category, amount] of changed) {
        const { changes } = (await send('budgetier/preview' as never, { name: 'budget/budget-amount', args: { month, category, amount } } as never)) as {
          changes: Cell[];
        };
        steps.push(changes);
      }
      const cells = mergeCells(steps);
      const applied = (await send(
        'budgetier/apply' as never,
        { cells: cells.map(({ dataset, row, column, after }) => ({ dataset, row, column, value: after })) } as never,
      )) as Cell[];
      await queryClient.invalidateQueries();
      const given = changed.reduce((sum, [id, amount]) => sum + amount - (saved[id] ?? 0), 0);
      recordBudget(applied, {
        label: t('Give it a job · {{month}}', { month: monthName }),
        done: t('Budgeted {{amount}} in {{month}}.', { amount: format(given, 'financial'), month: monthName }),
        source: 'next-step',
        month,
      });
      void navigate(-1);
    } catch (e) {
      showError(t('Couldn’t save these amounts. Nothing was changed.'), e);
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <Header
      back={() => (changed.length > 0 ? setLeaving(true) : void navigate(-1))}
      backLabel={t('Budget')}
      title={t('Give it a job')}
      right={
        <Button variant="ghost" onClick={() => void save()} busy={busy} disabled={!ready} data-testid="assign-done">
          {t('Done')}
        </Button>
      }
    />
  );

  return (
    <Screen header={header} testId="assign-screen">
      <div className="s-assign-head">
        <span className="s-assign-left">
          <Label>{t('Left to give')}</Label>
          <Money value={left} tone={left < 0 ? 'flare' : 'volt'} className="s-assign-amount" testId="assign-left" />
        </span>
        <span className="s-hint">{t('of {{amount}} to budget in {{month}}', { amount: format(toBudget, 'financial'), month: monthName })}</span>
      </div>
      <p className="s-hint s-assign-hint">
        {left < 0
          ? t('That’s more than you have to budget. Lower an amount, or the budget will show what went over.')
          : t('Type amounts the way you write them: 400 is 400.00. You can change any of them later.')}
      </p>
      {groups.map(g => (
        <section key={g.id} aria-label={g.name}>
          <div className="s-group s-assign-group">
            <span className="s-group-name">{g.name}</span>
          </div>
          {g.categories.map(c => (
            <label key={c.id} className="s-assign-row" data-testid={`assign-${c.name}`}>
              <span className="s-assign-name">{c.name}</span>
              <span className="s-assign-input">
                <AmountField compact value={amountOf(c.id)} sign={1} onChange={v => setTyped(prev => ({ ...prev, [c.id]: v }))} testId={`assign-input-${c.name}`} label={c.name} />
              </span>
            </label>
          ))}
        </section>
      ))}
      {rest && left > 0 && (
        <div className="s-assign-rest">
          <Button block onClick={() => setTyped(prev => ({ ...prev, [rest]: amountOf(rest) + left }))} data-testid="assign-rest">
            {t('Put the other {{amount}} in {{name}}', { amount: format(left, 'financial'), name: restName })}
          </Button>
        </div>
      )}
      {leaving && (
        <ActionSheet
          title={t('Leave without saving these amounts?')}
          onClose={() => setLeaving(false)}
          actions={[
            { key: 'save', label: t('Save them'), icon: 'check', onSelect: () => { setLeaving(false); void save(); } },
            { key: 'discard', label: t('Leave without saving'), icon: 'x', danger: true, onSelect: () => void navigate(-1) },
          ]}
        />
      )}
    </Screen>
  );
}
