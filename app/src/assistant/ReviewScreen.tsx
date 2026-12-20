// Every change the assistant suggests waits here. The person ticks what they
// want and applies it in one go; one Undo puts everything back.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { Icon } from '../ui/icons';
import { Button, cx, Empty, Header, Screen } from '../ui/kit';

import { useAssistant } from './AssistantProvider';
import { ApplyError } from './apply';
import { combinedDetails } from './combined';
import { monthValues, type MonthValues } from './tools';

export function ReviewScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const assistant = useAssistant();
  const proposals = useMemo(() => assistant?.proposals ?? [], [assistant?.proposals]);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(proposals.map(p => p.id)));
  const [busy, setBusy] = useState(false);

  // Suggestions that arrive while this screen is open start ticked.
  const ids = proposals.map(p => p.id).join(',');
  const [seen, setSeen] = useState(ids);
  useEffect(() => {
    if (ids === seen) return;
    const before = new Set(seen.split(','));
    setChosen(c => new Set([...c, ...proposals.filter(p => !before.has(p.id)).map(p => p.id)]));
    setSeen(ids);
  }, [ids, proposals, seen]);

  const toggle = (id: string) =>
    setChosen(c => {
      const next = new Set(c);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const selected = proposals.filter(p => chosen.has(p.id)).map(p => p.id);

  // Budget changes preview what they do together, not each one alone.
  const budgetType = assistant?.budgetType ?? 'envelope';
  const months = [...new Set(proposals.flatMap(p => (p.kind === 'set-budget' || p.kind === 'move' ? [p.month] : [])))].sort().join(',');
  const [values, setValues] = useState<Map<string, MonthValues>>(new Map());
  useEffect(() => {
    let cancelled = false;
    const list = months ? months.split(',') : [];
    void Promise.all(list.map(async m => [m, await monthValues(budgetType, m)] as const))
      .then(entries => !cancelled && setValues(new Map(entries)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [months, budgetType, ids]);
  const { data: { list: categories } = { list: [] } } = useCategories();
  const details = useMemo(() => {
    const names = new Map<string, string>(categories.map((c: CategoryEntity) => [c.id, c.name] as const));
    return combinedDetails(proposals, chosen, values, budgetType, id => (id === 'to-budget' ? t('To budget') : (names.get(id) ?? '')));
  }, [proposals, chosen, values, budgetType, categories, t]);

  const onApply = async () => {
    if (!assistant || !selected.length) return;
    setBusy(true);
    try {
      await assistant.apply(selected);
      navigate(-1);
    } catch (e) {
      dispatch(
        addNotification({
          notification: {
            type: 'error',
            message:
              e instanceof ApplyError && !e.rolledBack
                ? t('Some of these changes went through and couldn’t be taken back: {{error}} Check the budget before you try again.', { error: e.message })
                : t('Nothing was changed: {{error}}', { error: e instanceof Error ? e.message : String(e) }),
          },
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testId="assistant-review" header={<Header back title={t('Review changes')} />}>
      {proposals.length === 0 ? (
        <Empty icon="check" title={t('Nothing to review')}>
          <p className="s-hint">{t('Changes the assistant suggests wait here for you.')}</p>
        </Empty>
      ) : (
        <div className="s-review">
          <p className="s-hint s-review-intro">
            {t('The assistant suggested these. Nothing has changed yet. Untick anything you don’t want.')}
          </p>
          {proposals.map(p => {
            const on = chosen.has(p.id);
            return (
              <button
                key={p.id}
                type="button"
                className={cx('s-review-item', on && 's-review-on')}
                onClick={() => toggle(p.id)}
                aria-pressed={on}
                data-testid="review-item"
              >
                <span className={cx('s-review-box', on && 's-review-box-on')}>{on && <Icon name="check" size={14} />}</span>
                <span className="s-review-body">
                  <span className="s-review-title">{p.title}</span>
                  <span className="s-review-detail" data-testid="review-detail">
                    {details.get(p.id) ?? p.detail}
                  </span>
                  {p.reason && <span className="s-hint">{p.reason}</span>}
                </span>
              </button>
            );
          })}
          <div className="s-review-actions">
            <Button variant="primary" block busy={busy} disabled={!selected.length} onClick={() => void onApply()} data-testid="review-apply">
              {selected.length === 1 ? t('Apply 1 change') : t('Apply {{count}} changes', { count: selected.length })}
            </Button>
            <Button
              block
              onClick={() => {
                assistant?.dismiss(proposals.map(p => p.id));
                navigate(-1);
              }}
              data-testid="review-discard"
            >
              {t('Discard all')}
            </Button>
            <p className="s-hint">{t('You can undo everything you apply in one tap.')}</p>
          </div>
        </div>
      )}
    </Screen>
  );
}
