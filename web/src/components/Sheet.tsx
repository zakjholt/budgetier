import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Entry = { close: () => void; panel: () => HTMLElement | null };
const stack: Entry[] = [];

function onDocumentKeyDown(e: KeyboardEvent) {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (e.key === 'Escape') {
    e.stopPropagation();
    top.close();
    return;
  }
  if (e.key === 'Tab') {
    const el = top.panel();
    if (!el) return;
    const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !el.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !el.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  }
}

/** Bottom sheet on phones, centered dialog on desktop. Supports safe nesting. */
export function Sheet({
  open,
  onClose,
  label,
  header,
  children,
  footer,
  onBack,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onBack?: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const entry: Entry = { close: () => closeRef.current(), panel: () => panel.current };
    if (stack.length === 0) {
      document.addEventListener('keydown', onDocumentKeyDown);
      document.body.style.overflow = 'hidden';
    }
    stack.push(entry);
    const t = setTimeout(() => panel.current?.querySelector<HTMLElement>('[data-autofocus], button, input')?.focus(), 30);
    return () => {
      clearTimeout(t);
      const i = stack.indexOf(entry);
      if (i !== -1) stack.splice(i, 1);
      if (stack.length === 0) {
        document.removeEventListener('keydown', onDocumentKeyDown);
        document.body.style.overflow = '';
      }
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={panel} className="sheet" role="dialog" aria-modal="true" aria-label={label}>
        <div className="sheet-bar">
          {onBack ? (
            <button type="button" className="icon-btn plain" aria-label="Back" onClick={onBack}>
              <Icon name="left" size={18} />
            </button>
          ) : (
            <span style={{ width: 44 }} />
          )}
          <span className="sheet-grabber" aria-hidden="true" />
          <button type="button" className="icon-btn plain" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>
        {header && <header className="sheet-head">{header}</header>}
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}
