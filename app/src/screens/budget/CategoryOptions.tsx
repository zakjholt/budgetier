// A category's name, notes, hiding and deleting, as one view of its sheet
// instead of Actual's category menu. Goal lines (#template) live in the
// notes too; they stay out of the box and are kept when you save.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useNotes } from '@actual-app/web/src/hooks/useNotes';

import { useShowError } from '../../ui/errors';
import { Icon } from '../../ui/icons';
import { Button, Field, Input, TextArea } from '../../ui/kit';
import { splitGoalLines } from './categoryNotes';

export function CategoryOptions({
  category,
  groupHidden,
  onSave,
  onDelete,
  onBack,
  onDone,
}: {
  category: CategoryEntity;
  groupHidden: boolean;
  onSave: (category: CategoryEntity) => Promise<unknown> | void;
  onDelete: (id: string) => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const showError = useShowError();
  const saved = useNotes(category.id) ?? '';
  const { text, goalLines } = splitGoalLines(saved);
  const [name, setName] = useState(category.name);
  const [notes, setNotes] = useState(text);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  // The saved note arrives after the first render.
  useEffect(() => setNotes(text), [text]);

  const changed = name.trim() !== category.name || notes.trim() !== text.trim();
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      if (name.trim() !== category.name) await onSave({ ...category, name: name.trim() });
      if (notes.trim() !== text.trim()) await send('notes-save', { id: category.id, note: [notes.trim(), ...goalLines].filter(Boolean).join('\n') });
      onDone();
    } catch (e) {
      showError(t('Couldn’t save {{name}}.', { name: category.name }), e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="s-catsheet s-catsheet-move" data-testid="category-options">
      <button type="button" className="s-back-link" onClick={onBack}>
        <Icon name="chevronLeft" size={16} />
        {category.name}
      </button>
      <Field label={t('Name')}>
        <Input value={name} onChange={e => setName(e.target.value)} aria-label={t('Name')} data-testid="category-name" />
      </Field>
      <Field label={t('Notes')} hint={goalLines.length ? t('Its goal is kept separately, under Edit goal.') : undefined}>
        <TextArea value={notes} onChange={e => setNotes(e.target.value)} aria-label={t('Notes')} rows={3} data-testid="category-notes" />
      </Field>
      <Button variant="primary" block busy={busy} disabled={!changed || !name.trim()} onClick={() => void save()} data-testid="category-save">
        {t('Save')}
      </Button>
      <div className="s-catsheet-actions">
        {!groupHidden && (
          <button
            type="button"
            className="s-option"
            onClick={() => {
              void onSave({ ...category, hidden: !category.hidden });
              onDone();
            }}
            data-testid="category-hide"
          >
            <Icon name={category.hidden ? 'eye' : 'eyeOff'} size={18} />
            <span className="s-option-text">
              <span>{category.hidden ? t('Show {{name}} again', { name: category.name }) : t('Hide {{name}}', { name: category.name })}</span>
              <span className="t-dim">{category.hidden ? t('Back on the budget with the others') : t('Off the budget list; its money and history stay')}</span>
            </span>
          </button>
        )}
        {confirmDelete ? (
          <div className="s-catsheet-card s-catsheet-card-flare" data-testid="category-delete-confirm">
            <span>{t('Delete {{name}}? If it has money or transactions, you’ll pick where they go next.', { name: category.name })}</span>
            <Button variant="danger" block onClick={() => (onDelete(category.id), onDone())} data-testid="category-delete-yes">
              {t('Delete {{name}}', { name: category.name })}
            </Button>
            <Button variant="ghost" block onClick={() => setConfirmDelete(false)}>
              {t('Keep it')}
            </Button>
          </div>
        ) : (
          <button type="button" className="s-option t-danger" onClick={() => setConfirmDelete(true)} data-testid="category-delete">
            <Icon name="trash" size={18} />
            <span className="s-option-text">
              <span>{t('Delete {{name}}', { name: category.name })}</span>
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
