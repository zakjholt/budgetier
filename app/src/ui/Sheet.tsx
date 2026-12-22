// A bottom sheet for pickers and action menus.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { Icon, type IconName } from './icons';
import { cx, IconButton } from './kit';

/**
 * How far the bottom of the visible page sits above the bottom of the layout
 * viewport: the keyboard in iPhone Safari, which covers the page instead of
 * resizing it, or browser bars drawn over the page. 0 where the page resizes,
 * as in the phone apps.
 */
export function coveredBottom(innerHeight: number, view: { height: number; offsetTop: number }) {
  const gap = Math.round(innerHeight - view.height - view.offsetTop);
  return gap > 1 ? gap : 0;
}

export function useCoveredBottom() {
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setCovered(coveredBottom(window.innerHeight, vv));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, []);
  return covered;
}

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
  // Keep the whole sheet, and the button at its foot, above what covers the page.
  const covered = useCoveredBottom();
  // Drawn at the top of the page, outside the screen it opens from: iPhone
  // Safari can clip a fixed layer to the scrolling screen it sits in, which
  // left the bottom of the sheet behind the tab bar.
  return createPortal(
    <div className="s-sheet-backdrop" onClick={onClose} style={covered ? ({ bottom: covered, '--safe-bottom': '0px' } as CSSProperties) : undefined}>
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
    </div>,
    document.body,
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
