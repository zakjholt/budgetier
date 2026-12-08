import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { JarPicker } from '../components/JarPicker';
import { MiniJar } from '../components/MiniJar';
import { useToast } from '../components/Toast';
import { api, type Receipt, type Txn, type TxnDetail } from '../lib/api';
import { allocate, dayLabel, money } from '../lib/format';
import { useJars } from '../lib/jars';

type Line = { key: number; jarId: string; value: string; items: string };

/** "12.5" / "$1,234.56" -> cents; blank or junk -> 0. */
function toCents(value: string): number {
  const n = Math.round(parseFloat(value.replace(/[^0-9.]/g, '')) * 100);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
const asInput = (cents: number) => (cents / 100).toFixed(2);

export function SplitPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const txns = useQuery({ queryKey: ['transactions', 45], queryFn: () => api.get<Txn[]>('/api/transactions?days=45') });
  const fromList = txns.data?.find((t) => t.id === id);
  const direct = useQuery({
    queryKey: ['txn', id],
    queryFn: () => api.get<TxnDetail>(`/api/transactions/${id}`),
    enabled: !!id && !txns.isLoading && !fromList,
  });
  const txn: (Txn | (TxnDetail & { suggestion?: null })) | undefined = fromList ?? (direct.data ? { ...direct.data, suggestion: null } : undefined);
  const receipts = useQuery({ queryKey: ['receipts'], queryFn: () => api.get<Receipt[]>('/api/receipts'), enabled: !!txn?.receipt });
  const receipt = txn?.receipt ? receipts.data?.find((r) => r.id === txn.receipt!.id) : undefined;
  const month = (txn?.date ?? '').slice(0, 7);
  const { jars } = useJars(month || '2000-01');
  const total = Math.abs(txn?.amount ?? 0);

  const nextKey = useRef(1);
  const line = (jarId = '', value = '', items = ''): Line => ({ key: nextKey.current++, jarId, value, items });
  const [lines, setLines] = useState<Line[]>([]);
  const [picking, setPicking] = useState<number | null>(null);

  // Start with what it's filed under now (or the usual jar) holding the whole amount, plus an empty line.
  useEffect(() => {
    if (txn && lines.length === 0) {
      setLines([line(txn.categoryId ?? txn.suggestion?.id ?? '', asInput(total)), line()]);
    }
  }, [txn]); // eslint-disable-line react-hooks/exhaustive-deps

  const assigned = lines.reduce((a, l) => a + toCents(l.value), 0);
  const remaining = total - assigned;
  const filled = lines.filter((l) => toCents(l.value) > 0);
  const valid = remaining === 0 && filled.length >= 2 && filled.every((l) => l.jarId);

  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const fromReceipt = useMemo(() => {
    if (!receipt || receipt.items.length === 0) return null;
    const parts = allocate(total, receipt.items.map((i) => i.priceCents));
    const byJar = new Map<string, { cents: number; names: string[] }>();
    receipt.items.forEach((it, i) => {
      const k = it.suggestedCategoryId ?? `none-${i}`;
      const cur = byJar.get(k) ?? { cents: 0, names: [] };
      byJar.set(k, { cents: cur.cents + parts[i], names: [...cur.names, it.name] });
    });
    return [...byJar.entries()].map(([k, v]) => ({ jarId: k.startsWith('none-') ? '' : k, cents: v.cents, items: v.names.join(', ') }));
  }, [receipt, total]);

  const save = useMutation({
    mutationFn: () =>
      api.post(`/api/transactions/${id}/split`, {
        parts: filled.map((l) => ({ categoryId: l.jarId, amount: -toCents(l.value), notes: l.items || undefined })),
      }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast(`Split across ${filled.length} jars.`);
      navigate('/activity');
    },
  });

  if (txns.isLoading || (!fromList && direct.isLoading)) return <p className="empty">Loading…</p>;
  if (!txn) {
    return (
      <>
        <h1>Split</h1>
        <p className="empty">That purchase couldn’t be found.</p>
        <Link className="btn" to="/activity">
          Back to Activity
        </Link>
      </>
    );
  }
  if (txn.isSplit || txn.amount >= 0 || txn.isTransfer) {
    return (
      <>
        <h1>Split</h1>
        <p className="empty">{txn.isSplit ? 'This purchase is already split. Change it in Actual.' : 'Only purchases can be split here.'}</p>
        <Link className="btn" to="/activity">
          Back to Activity
        </Link>
      </>
    );
  }

  const pickingLine = lines.find((l) => l.key === picking);
  const lastLine = lines[lines.length - 1];
  const lastJar = jars.find((j) => j.id === lastLine?.jarId);

  return (
    <>
      <div className="row">
        <button className="icon-btn" aria-label="Back" onClick={() => navigate(-1)}>
          <Icon name="left" size={18} />
        </button>
        <span className="eyebrow">
          {dayLabel(txn.date)} · {txn.accountName}
        </span>
      </div>
      <div className="spread" style={{ alignItems: 'baseline' }}>
        <h1 style={{ fontSize: 28 }}>Split {txn.payeeName}</h1>
        <span className="amount" style={{ fontSize: 20 }}>
          {money(txn.amount)}
        </span>
      </div>

      {fromReceipt && !lines.some((l) => l.items) && (
        <div className="card warm row" style={{ gap: 12 }}>
          <Icon name="receipt" />
          <span style={{ flex: 1, fontSize: 14 }}>
            A <strong>{receipt!.merchant} receipt</strong> with {receipt!.items.length} item{receipt!.items.length > 1 ? 's' : ''} matches this charge.
          </span>
          <button className="btn primary small" onClick={() => setLines(fromReceipt.map((p) => line(p.jarId, asInput(p.cents), p.items)))}>
            Use its items
          </button>
        </div>
      )}

      {lines.map((l, i) => {
        const jar = jars.find((j) => j.id === l.jarId);
        const cents = toCents(l.value);
        // The purchase is already counted in the jar it's filed under now; give that back first.
        const base = jar && jar.balance != null ? (jar.id === txn.categoryId ? jar.balance + total : jar.balance) : null;
        const after = base != null ? base - cents : null;
        return (
          <div key={l.key} className="split-line">
            <div className="row">
              <button type="button" className="jar-btn" onClick={() => setPicking(l.key)} aria-label={`Line ${i + 1} jar: ${jar?.name ?? 'none chosen'}`}>
                {jar ? (
                  <>
                    <MiniJar fillPct={jar.fillPct} color={jar.color} over={jar.balance != null && jar.balance < 0} size={18} />
                    <span className="name">{jar.name}</span>
                  </>
                ) : (
                  <span className="placeholder">Choose a jar…</span>
                )}
                <Icon name="chevron" size={14} />
              </button>
              <label className="money-input">
                <span style={{ color: 'var(--muted)' }}>$</span>
                <span className="sr-only">Amount for line {i + 1}</span>
                <input inputMode="decimal" value={l.value} placeholder="0.00" onChange={(e) => update(l.key, { value: e.target.value })} />
              </label>
              <button
                type="button"
                className="icon-btn plain"
                style={{ width: 40 }}
                aria-label={`Remove line ${i + 1}`}
                disabled={lines.length <= 1}
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="spread" style={{ fontSize: 12, color: 'var(--muted)', padding: '0 2px' }}>
              <span>{base != null ? `${money(base)} in jar before this` : ''}</span>
              {after != null && cents > 0 && (
                <span style={{ color: after < 0 ? 'var(--over)' : undefined }}>
                  {after < 0 ? `${money(-after)} over after` : `${money(after)} left after`}
                </span>
              )}
            </div>
            <label>
              <span className="sr-only">Note for line {i + 1}</span>
              <input
                className="input"
                style={{ minHeight: 38, fontSize: 13 }}
                value={l.items}
                onChange={(e) => update(l.key, { items: e.target.value })}
                placeholder="Note or items (optional)"
              />
            </label>
          </div>
        );
      })}

      <div className="row">
        <button className="btn" style={{ flex: 1, borderStyle: 'dashed' }} onClick={() => setLines((ls) => [...ls, line()])}>
          + Add a jar
        </button>
        <button
          className="btn"
          onClick={() => {
            const parts = allocate(total, lines.map(() => 1));
            setLines((ls) => ls.map((l, i) => ({ ...l, value: asInput(parts[i]) })));
          }}
        >
          Split evenly
        </button>
      </div>

      <div className={`status-bar ${valid ? 'ok' : remaining < 0 ? 'over' : 'short'}`} role="status">
        <span>
          {valid
            ? 'Every cent has a jar'
            : remaining > 0
              ? `${money(remaining)} left to assign`
              : remaining < 0
                ? `${money(-remaining)} too much`
                : filled.length < 2
                  ? 'Split across at least 2 jars'
                  : 'Choose a jar for every line'}
        </span>
        {remaining > 0 && lastLine && (
          <button type="button" onClick={() => update(lastLine.key, { value: asInput(toCents(lastLine.value) + remaining) })}>
            Put it in {lastJar?.name ?? 'the last line'}
          </button>
        )}
      </div>

      {save.error && <p className="error">Couldn’t save: {(save.error as Error).message}</p>}
      <button type="button" className="btn primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? 'Saving…' : valid ? `Save split into ${filled.length} jars` : 'Save split'}
      </button>

      <JarPicker
        open={picking != null}
        onClose={() => setPicking(null)}
        onPick={(j) => {
          if (picking != null) update(picking, { jarId: j.id });
          setPicking(null);
        }}
        title={txn.payeeName}
        subtitle={`Split line · ${money(toCents(pickingLine?.value ?? '0'))}`}
        amount={-toCents(pickingLine?.value ?? '0')}
        month={month}
        suggestion={lines.findIndex((l) => l.key === picking) === 0 ? txn.suggestion : null}
        payeeName={txn.payeeName}
        selectedId={pickingLine?.jarId}
        filedIn={{ jarId: txn.categoryId, amount: txn.amount }}
      />
    </>
  );
}
