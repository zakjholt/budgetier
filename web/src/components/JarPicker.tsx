import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { MiniJar } from './MiniJar';
import { useJars, type JarInfo } from '../lib/jars';
import { money } from '../lib/format';

export type Suggestion = { id: string; name: string; count: number };

type Props = {
  open: boolean;
  onClose: () => void;
  onPick: (jar: JarInfo) => void;
  /** Purchase being filed, for context. */
  title: string;
  subtitle?: string;
  /** Signed cents (negative = money out). Used to show what each jar will have left. */
  amount: number;
  /** YYYY-MM of the purchase, whose jar figures to show. */
  month: string;
  suggestion?: Suggestion | null;
  payeeName?: string;
  selectedId?: string | null;
  /** Where the purchase is filed now: its amount is already counted in that jar's balance. */
  filedIn?: { jarId: string | null; amount: number } | null;
  footer?: ReactNode;
};

function leftText(j: JarInfo) {
  if (j.balance == null) return { left: '', after: '' };
  return { left: j.balance <= 0 ? (j.balance < 0 ? `${money(-j.balance, { whole: true })} over` : 'Empty') : `${money(j.balance, { whole: true })} left` };
}

export function JarPicker(props: Props) {
  const { open, onClose, onPick, title, subtitle, amount, month, suggestion, payeeName, selectedId, filedIn, footer } = props;
  const [query, setQuery] = useState('');
  const { jars, isLoading } = useJars(month, { income: amount > 0 });
  const searchRef = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    setQuery('');
    const t = setTimeout(() => searchRef.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [open, onClose]);

  const q = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const shown = jars.filter((j) => !q || j.name.toLowerCase().includes(q) || j.group.toLowerCase().includes(q));
    const byGroup = new Map<string, JarInfo[]>();
    for (const j of shown) byGroup.set(j.group, [...(byGroup.get(j.group) ?? []), j]);
    return [...byGroup.entries()];
  }, [jars, q]);
  // No point suggesting the jar it's already in.
  const suggested = suggestion && suggestion.id !== filedIn?.jarId ? jars.find((j) => j.id === suggestion.id) : undefined;

  if (!open) return null;

  const afterLine = (j: JarInfo) => {
    if (j.balance == null || amount >= 0) return null;
    // Take the purchase back out of the jar it's in now, then put this amount in.
    const base = filedIn && filedIn.jarId === j.id ? j.balance - filedIn.amount : j.balance;
    const after = base + amount;
    if (filedIn && filedIn.jarId === j.id && filedIn.amount === amount) return <span className="after">filed here now</span>;
    return after < 0 ? (
      <span className="after over">would go {money(-after)} over</span>
    ) : (
      <span className="after">{money(after)} after</span>
    );
  };

  const row = (j: JarInfo) => (
    <button key={j.id} className={`jar-row ${j.id === selectedId ? 'selected' : ''}`} onClick={() => onPick(j)}>
      <MiniJar fillPct={j.fillPct} color={j.color} over={j.balance != null && j.balance < 0} />
      <span className="jar-row-name">{j.name}</span>
      <span className="jar-row-figures">
        <span className={`left ${j.balance != null && j.balance < 0 ? 'over' : ''}`}>{leftText(j).left}</span>
        {afterLine(j)}
      </span>
    </button>
  );

  return createPortal(
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={`Choose a jar for ${title}`}>
        <div className="sheet-grabber" aria-hidden="true" />
        <header className="sheet-head">
          <div className="spread" style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0 }}>
              {subtitle && <span className="eyebrow">{subtitle}</span>}
              <h2 className="sheet-title">{title}</h2>
            </div>
            <div className="row">
              <span className="amount" style={{ fontSize: 20, paddingTop: 18 }}>
                {money(amount, { sign: true })}
              </span>
              <button className="icon-btn sheet-close" aria-label="Close" onClick={onClose}>
                <Icon name="close" size={18} />
              </button>
            </div>
          </div>
          <label className="search" style={{ background: 'var(--surface)' }}>
            <Icon name="search" size={18} />
            <span className="sr-only">Search jars</span>
            <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search jars or groups" />
          </label>
        </header>

        <div className="sheet-body">
          {isLoading && <p className="empty">Loading jars…</p>}
          {!q && suggested && (
            <>
              <h3 className="label sheet-section">Suggested</h3>
              <button className={`jar-row suggested ${suggested.id === selectedId ? 'selected' : ''}`} onClick={() => onPick(suggested)}>
                <MiniJar fillPct={suggested.fillPct} color={suggested.color} over={suggested.balance != null && suggested.balance < 0} size={26} />
                <span className="jar-row-name">
                  {suggested.name}
                  {payeeName && (
                    <span className="why">
                      {suggestion!.count > 1
                        ? `You put ${payeeName} here the last ${suggestion!.count} times`
                        : `You put ${payeeName} here last time`}
                    </span>
                  )}
                </span>
                <span className="jar-row-figures">
                  <span className="left">{leftText(suggested).left}</span>
                  {afterLine(suggested)}
                </span>
              </button>
            </>
          )}
          {groups.map(([group, list]) => (
            <div key={group}>
              <h3 className="label sheet-section">{group}</h3>
              {list.map(row)}
            </div>
          ))}
          {!isLoading && groups.length === 0 && <p className="empty">No jar called “{query}”.</p>}
        </div>

        {footer && <footer className="sheet-foot">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}
