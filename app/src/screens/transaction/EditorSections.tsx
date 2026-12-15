// Parts of the transaction form that only show some of the time: the
// "1 of N need a category" strip, split lines, and the quiet actions at the
// bottom.
import { useTranslation } from 'react-i18next';

import type { TransactionEntity } from '@actual-app/core/types/models';

import { Icon } from '../../ui/icons';
import { Button, IconButton, Label, Money } from '../../ui/kit';

import { AmountField, PickButton } from './Fields';

export function QueueStrip({ index, count, onSkip }: { index: number; count: number; onSkip?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="s-queue" data-testid="categorize-queue">
      <Icon name="alert" size={15} />
      <span className="s-queue-text">{t('{{index}} of {{count}} need a category', { index: index + 1, count })}</span>
      <span className="s-queue-bar" aria-hidden>
        <span style={{ width: `${((index + 1) / count) * 100}%` }} />
      </span>
      {onSkip && (
        <button type="button" className="s-queue-skip" onClick={onSkip} data-testid="queue-skip">
          {t('Skip')}
        </button>
      )}
    </div>
  );
}

export function SplitLines({
  lines,
  sign,
  remaining,
  categoryName,
  onPickCategory,
  onAmount,
  onRemove,
  onAdd,
}: {
  lines: TransactionEntity[];
  sign: number;
  remaining: number;
  categoryName: (id: string | null | undefined) => string;
  onPickCategory: (line: TransactionEntity) => void;
  onAmount: (line: TransactionEntity, amount: number) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="s-split" data-testid="splits">
      <div className="s-split-head">
        <Label>{t('Split')}</Label>
        <Money value={sign * remaining} tone={remaining === 0 ? 'volt' : 'flare'} testId="split-remaining" />
        <Label>{t('left')}</Label>
      </div>
      {lines.map((line, i) => (
        <div className="s-split-line" key={line.id} data-testid={`split-${i}`}>
          <PickButton
            label={t('Category')}
            value={categoryName(line.category)}
            placeholder={t('Choose category')}
            onClick={() => onPickCategory(line)}
          />
          <AmountField compact value={line.amount} sign={sign} onChange={amount => onAmount(line, amount)} testId={`split-amount-${i}`} />
          {line.amount === 0 && remaining !== 0 ? (
            <IconButton icon="arrowDown" label={t('Fill remaining amount')} onClick={() => onAmount(line, remaining)} data-testid={`split-fill-${i}`} />
          ) : (
            <IconButton icon="trash" label={t('Remove split line')} onClick={() => onRemove(line.id)} />
          )}
        </div>
      ))}
      <Button variant="ghost" icon="plus" onClick={onAdd} data-testid="add-split">
        {t('Add split line')}
      </Button>
    </section>
  );
}

/** Split, Duplicate and Delete, kept small so none is tapped by accident. */
export function QuietActions({
  onRepeat,
  onSplit,
  onDuplicate,
  onDelete,
}: {
  onRepeat?: () => void;
  onSplit?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="s-quiet-actions">
      {onRepeat && (
        <button type="button" className="s-quiet" onClick={onRepeat} data-testid="repeat-transaction">
          <Icon name="repeat" size={15} />
          {t('Repeat')}
        </button>
      )}
      {onSplit && (
        <button type="button" className="s-quiet" onClick={onSplit} data-testid="add-split">
          <Icon name="split" size={15} />
          {t('Split')}
        </button>
      )}
      {onDuplicate && (
        <button type="button" className="s-quiet" onClick={onDuplicate}>
          <Icon name="copy" size={15} />
          {t('Duplicate')}
        </button>
      )}
      {onDelete && (
        <button type="button" className="s-quiet t-danger" onClick={onDelete} data-testid="delete-transaction">
          <Icon name="trash" size={15} />
          {t('Delete')}
        </button>
      )}
    </div>
  );
}
