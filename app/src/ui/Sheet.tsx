// A bottom sheet for pickers and action menus.
import { useEffect, type ReactNode } from 'react';

import { Icon, type IconName } from './icons';
import { cx, IconButton } from './kit';

export function Sheet({
  title,
  onClose,
  children,
  testId,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="s-sheet-backdrop" onClick={onClose}>
      <div
        className="s-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        data-testid={testId}
        onClick={e => e.stopPropagation()}
      >
        <div className="s-sheet-head">
          <h2>{title}</h2>
          <IconButton icon="x" label="Close" onClick={onClose} />
        </div>
        <div className="s-sheet-body">{children}</div>
      </div>
    </div>
  );
}

export type SheetAction = {
  key: string;
  label: ReactNode;
  icon?: IconName;
  danger?: boolean;
  selected?: boolean;
  right?: ReactNode;
  onSelect: () => void;
};

export function ActionSheet({
  title,
  actions,
  onClose,
  testId,
}: {
  title: ReactNode;
  actions: SheetAction[];
  onClose: () => void;
  testId?: string;
}) {
  return (
    <Sheet title={title} onClose={onClose} testId={testId}>
      {actions.map(action => (
        <button
          key={action.key}
          type="button"
          className={cx('s-option', action.selected && 's-option-selected', action.danger && 't-danger')}
          onClick={() => {
            onClose();
            action.onSelect();
          }}
        >
          {action.icon && <Icon name={action.icon} size={18} />}
          <span>{action.label}</span>
          {action.right}
          {action.selected && <Icon name="check" size={16} />}
        </button>
      ))}
    </Sheet>
  );
}
