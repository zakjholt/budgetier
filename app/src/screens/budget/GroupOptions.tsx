// A category group's options in Budgetier's own sheet, in place of Actual's
// group menu: add a category, rename, notes, sort, fill its goals, hide or
// delete. Sorting and filling show what they change first, as before.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import type { CategoryGroupEntity } from '@actual-app/core/types/models';

import { useNotes } from '@actual-app/web/src/hooks/useNotes';

import { useShowError } from '../../ui/errors';
import { Icon, type IconName } from '../../ui/icons';
import { Button, Field, Input, TextArea } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

export type GroupActions = {
  addCategory: (groupId: string, name: string, isIncome: boolean) => Promise<unknown>;
  saveGroup: (group: CategoryGroupEntity) => Promise<unknown>;
  deleteGroup: (id: string) => void;
  sort: (group: CategoryGroupEntity, direction: 'asc' | 'desc') => void;
  fillGoals?: (group: CategoryGroupEntity) => void;
};

export function GroupOptions({ group, actions, onClose }: { group: CategoryGroupEntity; actions: GroupActions; onClose: () => void }) {
  const { t } = useTranslation();
  const showError = useShowError();
  const savedNotes = useNotes(group.id) ?? '';
  const [name, setName] = useState(group.name);
  const [notes, setNotes] = useState(savedNotes);
  const [newCat, setNewCat] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setNotes(savedNotes), [savedNotes]);

  const run = async (fn: () => Promise<unknown>, failed: string) => {
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (e) {
      showError(failed, e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async () => {
    const n = newCat.trim();
    if (!n) return;
    if (await run(() => actions.addCategory(group.id, n, !!group.is_income), t('Couldn’t add {{name}}.', { name: n }))) setNewCat('');
  };
  const save = async () => {
    const ok = await run(async () => {
      if (name.trim() && name.trim() !== group.name) await actions.saveGroup({ ...group, name: name.trim() });
      if (notes.trim() !== savedNotes.trim()) await send('notes-save', { id: group.id, note: notes.trim() });
    }, t('Couldn’t save {{name}}.', { name: group.name }));
    if (ok) onClose();
  };
  const changed = (name.trim() && name.trim() !== group.name) || notes.trim() !== savedNotes.trim();

  const option = (icon: IconName, label: string, sub: string | undefined, onClick: () => void, testId: string, danger = false) => (
    <button type="button" className={danger ? 's-option t-danger' : 's-option'} onClick={onClick} data-testid={testId}>
      <Icon name={icon} size={18} />
      <span className="s-option-text">
        <span>{label}</span>
        {sub && <span className="t-dim">{sub}</span>}
      </span>
    </button>
  );

  return (
    <Sheet title={t('{{name}} options', { name: group.name })} onClose={onClose} testId="group-options">
      <div className="s-catsheet s-catsheet-move">
        <Field label={t('Add a category to {{name}}', { name: group.name })}>
          <div className="s-row" style={{ gap: 8 }}>
            <Input
              value={newCat}
              onChange={e => setNewCat(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && void add()}
              placeholder={t('New category name')}
              aria-label={t('New category name')}
              data-testid="group-new-category"
            />
            <Button variant="secondary" disabled={!newCat.trim() || busy} onClick={() => void add()} data-testid="group-add-category">
              {t('Add')}
            </Button>
          </div>
        </Field>
        <Field label={t('Name')}>
          <Input value={name} onChange={e => setName(e.target.value)} aria-label={t('Group name')} data-testid="group-name" />
        </Field>
        <Field label={t('Notes')}>
          <TextArea value={notes} onChange={e => setNotes(e.target.value)} aria-label={t('Group notes')} rows={2} data-testid="group-notes" />
        </Field>
        <Button variant="primary" block busy={busy} disabled={!changed} onClick={() => void save()} data-testid="group-save">
          {t('Save')}
        </Button>
        <div className="s-catsheet-actions">
          {option('arrowDown', t('Sort A to Z'), undefined, () => (onClose(), actions.sort(group, 'asc')), 'group-sort-asc')}
          {option('arrowUp', t('Sort Z to A'), undefined, () => (onClose(), actions.sort(group, 'desc')), 'group-sort-desc')}
          {actions.fillGoals && (group.categories ?? []).some(c => !!c.goal_def) &&
            option('target', t('Fill {{name}} from goals', { name: group.name }), t('Shows what changes first'), () => (onClose(), actions.fillGoals?.(group)), 'group-fill')}
          {option(
            group.hidden ? 'eye' : 'eyeOff',
            group.hidden ? t('Show {{name}} again', { name: group.name }) : t('Hide {{name}}', { name: group.name }),
            group.hidden ? undefined : t('Off the budget list; its money and history stay'),
            () => {
              void actions.saveGroup({ ...group, hidden: !group.hidden });
              onClose();
            },
            'group-hide',
          )}
          {confirmDelete ? (
            <div className="s-catsheet-card s-catsheet-card-flare" data-testid="group-delete-confirm">
              <span>{t('Delete {{name}} and its categories? If they have money or transactions, you’ll pick where they go next.', { name: group.name })}</span>
              <Button variant="danger" block onClick={() => (onClose(), actions.deleteGroup(group.id))} data-testid="group-delete-yes">
                {t('Delete {{name}}', { name: group.name })}
              </Button>
              <Button variant="ghost" block onClick={() => setConfirmDelete(false)}>
                {t('Keep it')}
              </Button>
            </div>
          ) : (
            option('trash', t('Delete {{name}}', { name: group.name }), undefined, () => setConfirmDelete(true), 'group-delete', true)
          )}
        </div>
      </div>
    </Sheet>
  );
}
