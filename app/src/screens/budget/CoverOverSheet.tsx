// Budgeted more than you have: take it back from categories that can spare
// it, best first, as Move money would. Each pick moves money back to To
// budget as one change in Recent changes, with Undo.
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';

import { useChanges } from '../../changes/ChangesProvider';
import { useShowError } from '../../ui/errors';
import { Label, Money } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';
import { rankSources, setAsideCategories, TO_BUDGET, useBalances, useBillsDue } from './coverSources';
import { moveAction } from './MoveMoney';

export function CoverOverSheet({ month, overBy, onClose }: { month: string; overBy: number; onClose: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const showError = useShowError();
  const { applyNow } = useChanges();
  const [busy, setBusy] = useState(false);
  const { data: { list: all, grouped: groups } = { list: [], grouped: [] } } = useCategories();
  const categories = useMemo(() => all.filter(c => !c.is_income), [all]);
  const { balances, ready } = useBalances(month, categories);
  const billsDue = useBillsDue(month);
  const groupName = (id: string) => groups.find(g => g.id === id)?.name ?? '';
  const setAside = useMemo(() => setAsideCategories(categories, groupName, billsDue ?? new Set()), [categories, groups, billsDue]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = categories.filter(c => !c.hidden && !groups.find(g => g.id === c.group)?.hidden);
  const sources = ready
    ? rankSources({ id: TO_BUDGET, name: '', group: '' }, visible, balances, setAside, t('To budget')).filter(s => s.id !== TO_BUDGET)
    : [];
  const money = (n: number) => format(n, 'financial');

  const take = async (id: string, name: string, left: number) => {
    const amount = Math.min(overBy, left);
    setBusy(true);
    try {
      await applyNow([moveAction(month, 'out', id, TO_BUDGET, amount, format.currency.code)], {
        label: t('Took {{amount}} back from {{name}}', { amount: money(amount), name }),
        done:
          amount < overBy
            ? t('Took {{amount}} back from {{name}}. {{rest}} is still over-budgeted.', { amount: money(amount), name, rest: money(overBy - amount) })
            : t('Took {{amount}} back from {{name}}. Nothing is over-budgeted now.', { amount: money(amount), name }),
        source: 'next-step',
        month,
      });
      onClose();
    } catch (e) {
      showError(t('Couldn’t move the money. Nothing was changed.'), e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title={t('Take back {{amount}}', { amount: money(overBy) })} onClose={onClose} testId="cover-over-sheet">
      <p className="s-hint" style={{ margin: '0 16px 8px' }}>
        {t('You budgeted more than you have. Pick a category that can spare it, and the money goes back to To budget.')}
      </p>
      <div className="s-catpick-group">
        <Label className="s-catpick-head">{t('Has money to spare')}</Label>
        {!ready ? (
          <p className="s-hint" style={{ margin: '0 16px' }}>{t('Working out what each category has left…')}</p>
        ) : sources.length === 0 ? (
          <p className="s-hint" style={{ margin: '0 16px' }}>{t('No category has money left this month.')}</p>
        ) : (
          sources.map(s => (
            <button
              key={s.id}
              type="button"
              className="s-option s-catpick-row"
              disabled={busy}
              onClick={() => void take(s.id, s.name, s.left)}
              data-testid={`cover-over-${s.name}`}
            >
              <span className="s-catpick-text">
                <span className="s-catpick-name">{s.name}</span>
                <span className="s-catpick-sub">
                  {s.left >= overBy
                    ? t('Takes all {{amount}}', { amount: money(overBy) })
                    : t('Takes {{amount}}, all it has', { amount: money(s.left) })}
                  {setAside.has(s.id) ? ` · ${t('set aside for something')}` : ''}
                </span>
              </span>
              <span className="s-catpick-left">
                <Money value={s.left} tone="volt" />
                <span className="s-catpick-sub">{t('left')}</span>
              </span>
            </button>
          ))
        )}
      </div>
    </Sheet>
  );
}
