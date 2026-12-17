// The sheet that shows what a bulk change will do before it happens: each
// category's old and new amount, ticks to leave any out, and what it does
// to Budgeted and To budget. Also used to undo a change from Recent changes.
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useShowError } from '../ui/errors';
import { Icon } from '../ui/icons';
import { Banner, Button, cx, Label, Money } from '../ui/kit';
import { Sheet } from '../ui/Sheet';

export type SheetRow = {
  key: string;
  /** Rows with the same group sit under one heading. */
  group?: string;
  label: ReactNode;
  sub?: ReactNode;
  /** Amounts in cents. Leave out for a row that isn't money. */
  before?: number;
  after?: number;
  beforeText?: ReactNode;
  afterText?: ReactNode;
  note?: ReactNode;
  /** Starts unticked (for undo: changed again since). */
  off?: boolean;
};

export type PreviewSheetProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  rows: SheetRow[];
  /** Rows can be left out one by one. */
  tickable?: boolean;
  stats?: Array<{ label: ReactNode; value: ReactNode }>;
  order?: { before: string[]; after: string[] };
  warning?: ReactNode;
  actionLabel: (count: number) => ReactNode;
  danger?: boolean;
  hint?: ReactNode;
  onConfirm: (keys: Set<string>) => void | Promise<void>;
  onCancel: () => void;
};

export function PreviewSheet({
  title,
  subtitle,
  rows,
  tickable,
  stats,
  order,
  warning,
  actionLabel,
  danger,
  hint,
  onConfirm,
  onCancel,
}: PreviewSheetProps) {
  const { t } = useTranslation();
  const showError = useShowError();
  const [ticked, setTicked] = useState(() => new Set(rows.filter(r => !r.off).map(r => r.key)));
  const [busy, setBusy] = useState(false);
  const count = tickable ? ticked.size : rows.length;
  const toggle = (key: string) =>
    setTicked(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const groups = useMemo(() => groupRows(rows), [rows]);

  return (
    <Sheet title={title} onClose={onCancel} testId="preview-sheet">
      <div className="s-preview">
        {subtitle && <p className="s-preview-sub">{subtitle}</p>}
        {stats && stats.length > 0 && (
          <div className="s-preview-stats">
            {stats.map((s, i) => (
              <div key={i} className="s-preview-stat">
                <Label>{s.label}</Label>
                <span>{s.value}</span>
              </div>
            ))}
          </div>
        )}
        {warning && <Banner tone="flare" icon="alert">{warning}</Banner>}
        {order ? (
          <div className="s-preview-order" data-testid="preview-order">
            <div>
              <Label>{t('Now')}</Label>
              <ol>{order.before.map((n, i) => <li key={i}>{n}</li>)}</ol>
            </div>
            <div>
              <Label>{t('After')}</Label>
              <ol>
                {order.after.map((n, i) => (
                  <li key={i} className={cx(order.before[i] !== n && 's-preview-moved')}>
                    {n}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        ) : (
          <>
            {tickable && rows.length > 1 && (
              <div className="s-preview-head">
                <Label>{t('Each change')}</Label>
                <span className="s-hint">{t('Untick any to leave as it is')}</span>
              </div>
            )}
            <div className="s-preview-rows">
              {groups.map(([group, list]) => (
                <div key={group ?? ''}>
                  {group && <div className="s-option-group"><Label>{group}</Label></div>}
                  {list.map(row => (
                    <PreviewRowView
                      key={row.key}
                      row={row}
                      tickable={!!tickable && rows.length > 1}
                      on={ticked.has(row.key)}
                      onToggle={() => toggle(row.key)}
                    />
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="s-preview-actions">
        <div className="s-row">
          <Button block onClick={onCancel} disabled={busy}>
            {t('Cancel')}
          </Button>
          <Button
            block
            variant={danger ? 'danger' : 'primary'}
            busy={busy}
            disabled={!!tickable && count === 0}
            data-testid="preview-confirm"
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm(tickable ? ticked : new Set(rows.map(r => r.key)));
              } catch (e) {
                showError(t('That didn’t finish. Check the budget before you try again.'), e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {actionLabel(count)}
          </Button>
        </div>
        {hint && <p className="s-hint s-preview-hint">{hint}</p>}
      </div>
    </Sheet>
  );
}

function groupRows(rows: SheetRow[]): Array<[string | undefined, SheetRow[]]> {
  const out: Array<[string | undefined, SheetRow[]]> = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last[0] === r.group) last[1].push(r);
    else out.push([r.group, [r]]);
  }
  return out;
}

/** The rows on their own, read only, as Recent changes shows them. */
export function PreviewRowList({ rows }: { rows: SheetRow[] }) {
  return (
    <div className="s-preview-rows">
      {groupRows(rows).map(([group, list]) => (
        <div key={group ?? ''}>
          {group && <div className="s-option-group"><Label>{group}</Label></div>}
          {list.map(row => (
            <PreviewRowView key={row.key} row={row} tickable={false} on onToggle={() => undefined} />
          ))}
        </div>
      ))}
    </div>
  );
}

function PreviewRowView({ row, tickable, on, onToggle }: { row: SheetRow; tickable: boolean; on: boolean; onToggle: () => void }) {
  const delta = row.before != null && row.after != null ? row.after - row.before : null;
  const content = (
    <>
      <span className="s-preview-name">
        <span>{row.label}</span>
        {row.sub && <span className="s-hint">{row.sub}</span>}
        {row.note && <span className="s-preview-note">{row.note}</span>}
      </span>
      <span className="s-preview-vals">
        <span className="s-preview-change">
          {row.beforeText ?? <Money value={row.before} className="s-preview-old" />}
          <Icon name="chevronRight" size={12} />
          {row.afterText ?? <Money value={row.after} />}
        </span>
        {delta != null && delta !== 0 && (
          <span className={cx('s-preview-delta', delta > 0 ? 's-preview-up' : 's-preview-down')}>
            <Money value={delta} sign />
          </span>
        )}
      </span>
    </>
  );
  return tickable ? (
    <label className={cx('s-preview-row', !on && 's-preview-off')} data-testid="preview-row">
      <input type="checkbox" checked={on} onChange={onToggle} aria-label={typeof row.label === 'string' ? row.label : undefined} />
      {content}
    </label>
  ) : (
    <div className="s-preview-row" data-testid="preview-row">
      {content}
    </div>
  );
}
