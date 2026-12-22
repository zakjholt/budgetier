// Signal's building blocks. Layout and colour live in signal.css; these
// components only add structure and accessibility.
import { forwardRef, useLayoutEffect, useRef } from 'react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useNavigate } from 'react-router';

import { fitBackLabel } from './headerFit';
import { Icon } from './icons';
import type { IconName } from './icons';
import { PullIndicator, usePullToRefresh } from './pullToRefresh';
import { useHideAmounts } from '../screens/settings/hideAmounts';

export function cx(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(' ');
}

export function Screen({
  header,
  children,
  footer,
  className,
  testId,
  onRefresh,
}: {
  header?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  testId?: string;
  /** Pull down from the top to run this, with a spinner while it runs. */
  onRefresh?: () => Promise<unknown>;
}) {
  const bodyRef = useRef<HTMLElement>(null);
  const pull = usePullToRefresh(bodyRef, onRefresh);
  return (
    <div className={cx('s-screen', className)} data-testid={testId}>
      {header}
      <main className="s-screen-body" ref={bodyRef}>
        {pull.enabled && <PullIndicator pull={pull.pull} busy={pull.busy} dragging={pull.dragging} />}
        {children}
      </main>
      {footer}
    </div>
  );
}

// Keeps the back button's words only while they fit (ui/headerFit.ts):
// checked after every render, when the header changes size, and once the
// theme's fonts have loaded.
function useBackLabelFit(ref: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    if (ref.current) fitBackLabel(ref.current);
  });
  useLayoutEffect(() => {
    const header = ref.current;
    if (!header) return;
    const check = () => fitBackLabel(header);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    observer?.observe(header);
    let live = true;
    document.fonts?.ready.then(() => live && check());
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [ref]);
}

export function Header({
  title,
  back,
  backLabel,
  left,
  right,
  center,
}: {
  title?: ReactNode;
  back?: string | (() => void) | true;
  backLabel?: string;
  left?: ReactNode;
  right?: ReactNode;
  center?: ReactNode;
}) {
  const navigate = useNavigate();
  const onBack =
    back === true
      ? () => navigate(-1)
      : typeof back === 'string'
        ? () => navigate(back)
        : back;
  const headerRef = useRef<HTMLElement>(null);
  useBackLabelFit(headerRef);
  return (
    <header className="s-header" ref={headerRef}>
      <div className="s-header-side">
        {onBack && (
          <button type="button" className="s-back" onClick={onBack} aria-label={backLabel ?? 'Back'}>
            <Icon name="chevronLeft" size={20} />
            {backLabel && <span className="s-back-label">{backLabel}</span>}
          </button>
        )}
        {left}
      </div>
      <div className="s-header-center">
        {center ?? (title != null && <h1 className="s-title">{title}</h1>)}
      </div>
      <div className="s-header-side s-header-right">{right}</div>
    </header>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  block?: boolean;
  busy?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', icon, block, busy, className, children, disabled, type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx('s-btn', `s-btn-${variant}`, block && 's-btn-block', className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...props}
    >
      {busy ? <Spinner size={14} /> : icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  );
});

export function IconButton({
  icon,
  label,
  className,
  active,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; active?: boolean }) {
  return (
    <button
      type="button"
      className={cx('s-iconbtn', active && 's-iconbtn-active', className)}
      aria-label={label}
      title={label}
      {...props}
    >
      <Icon name={icon} size={18} />
    </button>
  );
}

export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('s-label', className)}>{children}</span>;
}

export function Field({
  label,
  children,
  hint,
  error,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  className?: string;
}) {
  return (
    <label className={cx('s-field', className)}>
      <span className="s-label">{label}</span>
      {children}
      {hint && <span className="s-hint">{hint}</span>}
      {error && (
        <span className="s-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cx('s-input', className)} {...props} />;
  },
);

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="s-select-wrap">
      <select className={cx('s-input', 's-select', className)} {...props}>
        {children}
      </select>
      <Icon name="chevronDown" size={14} className="s-select-caret" />
    </div>
  );
}

export function TextArea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx('s-input', 's-textarea', className)} {...props} />;
}

export function Spinner({ size = 18 }: { size?: number }) {
  return <span className="s-spinner" style={{ width: size, height: size }} role="status" aria-label="Loading" />;
}

export function Loading({ text }: { text?: ReactNode }) {
  return (
    <div className="s-loading">
      <Spinner size={22} />
      {text && <span>{text}</span>}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon?: IconName; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="s-empty">
      {icon && <Icon name={icon} size={28} />}
      <p className="s-empty-title">{title}</p>
      {children}
    </div>
  );
}

export type Tone = 'volt' | 'flare' | 'wire' | 'dim' | 'text' | 'danger';

export function toneFor(value: number | null | undefined, { zero = 'dim' }: { zero?: Tone } = {}): Tone {
  if (value == null || value === 0) return zero;
  return value > 0 ? 'volt' : 'flare';
}

// Amounts are Actual's integer cents. The text follows the budget's number
// format, currency and privacy settings.
export function Money({
  value,
  tone,
  sign,
  className,
  testId,
}: {
  value: number | null | undefined;
  tone?: Tone;
  sign?: boolean;
  className?: string;
  testId?: string;
}) {
  const format = useFormat();
  const [privacy] = useHideAmounts();
  // `|| 0` turns negative zero (like -spent when nothing is spent) into 0, so it never reads -0.00.
  const text = format(value || 0, sign ? 'financial-with-sign' : 'financial');
  return (
    <span
      className={cx('s-money', tone && `t-${tone}`, privacy && 's-private', className)}
      data-testid={testId}
    >
      {text}
    </span>
  );
}

export function Chip({
  children,
  active,
  onClick,
  tone,
  icon,
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
  tone?: Tone;
  icon?: IconName;
}) {
  return (
    <button
      type="button"
      className={cx('s-chip', active && 's-chip-active', tone && `t-${tone}`)}
      aria-pressed={active}
      onClick={onClick}
    >
      {icon && <Icon name={icon} size={13} />}
      {children}
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: ReactNode }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="s-segmented" role="tablist" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          className={cx('s-segment', option.value === value && 's-segment-active')}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function ListRow({
  title,
  subtitle,
  icon,
  right,
  onClick,
  chevron,
  danger,
  testId,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: IconName;
  right?: ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  danger?: boolean;
  testId?: string;
}) {
  const content = (
    <>
      {icon && (
        <span className="s-listrow-icon">
          <Icon name={icon} size={18} />
        </span>
      )}
      <span className="s-listrow-text">
        <span className={cx('s-listrow-title', danger && 't-danger')}>{title}</span>
        {subtitle && <span className="s-listrow-sub">{subtitle}</span>}
      </span>
      {right}
      {chevron && <Icon name="chevronRight" size={16} className="s-listrow-chevron" />}
    </>
  );
  return onClick ? (
    <button type="button" className="s-listrow" onClick={onClick} data-testid={testId}>
      {content}
    </button>
  ) : (
    <div className="s-listrow" data-testid={testId}>
      {content}
    </div>
  );
}

export function Section({ title, children, right }: { title?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="s-section">
      {(title || right) && (
        <div className="s-section-head">
          {title && <Label>{title}</Label>}
          {right}
        </div>
      )}
      <div className="s-section-body">{children}</div>
    </section>
  );
}

export function Banner({ tone = 'wire', icon = 'info', children }: { tone?: Tone; icon?: IconName; children: ReactNode }) {
  return (
    <div className={cx('s-banner', `s-banner-${tone}`)} role="status">
      <Icon name={icon} size={16} />
      <div>{children}</div>
    </div>
  );
}
