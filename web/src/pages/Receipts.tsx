import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { JarButton } from '../components/JarButton';
import { useCategoryGroups } from '../lib/jars';
import { Icon } from '../components/Icon';
import { api, type Me, type Receipt } from '../lib/api';
import { allocate, dayLabel, money } from '../lib/format';

const STATUS_TEXT: Record<Receipt['status'], string> = {
  matched: 'Ready to confirm',
  review: 'Check the match',
  unmatched: 'Waiting for the charge',
  applied: 'Done',
  dismissed: 'Hidden',
};

const FILTERS = [
  { id: 'todo', label: 'Needs you', test: (r: Receipt) => r.status === 'matched' || r.status === 'review' },
  { id: 'waiting', label: 'Waiting', test: (r: Receipt) => r.status === 'unmatched' },
  { id: 'done', label: 'Done', test: (r: Receipt) => r.status === 'applied' },
] as const;

function ReceiptDetail({ r, onDone }: { r: Receipt; onDone: () => void }) {
  const qc = useQueryClient();
  const { data: groups } = useCategoryGroups();
  const names = useMemo(() => new Map((groups ?? []).flatMap((g) => g.categories.map((c) => [c.id, c.name] as const))), [groups]);
  const [txnId, setTxnId] = useState(r.candidates[0]?.transactionId ?? '');
  const [itemCats, setItemCats] = useState<string[]>(r.items.map((i) => i.suggestedCategoryId ?? ''));
  const [wholeCat, setWholeCat] = useState('');
  const charge = r.candidates.find((c) => c.transactionId === txnId);
  const byItem = r.items.length > 0 && r.items.some((i) => i.priceCents > 0);

  const preview = useMemo(() => {
    if (!charge) return [];
    if (!byItem) return wholeCat ? [{ id: wholeCat, amount: charge.amount }] : [];
    if (itemCats.some((c) => !c)) return [];
    const parts = allocate(charge.amount, r.items.map((i) => i.priceCents));
    const sums = new Map<string, number>();
    itemCats.forEach((c, i) => sums.set(c, (sums.get(c) ?? 0) + parts[i]));
    return [...sums.entries()].map(([id, amount]) => ({ id, amount }));
  }, [charge, byItem, wholeCat, itemCats, r.items]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['receipts'] });
    void qc.invalidateQueries({ queryKey: ['transactions'] });
    void qc.invalidateQueries({ queryKey: ['month'] });
  };
  const apply = useMutation({
    mutationFn: () =>
      api.post(`/api/receipts/${r.id}/apply`, byItem ? { transactionId: txnId, itemCategories: itemCats } : { transactionId: txnId, categoryId: wholeCat }),
    onSuccess: () => {
      refresh();
      onDone();
    },
  });
  const dismiss = useMutation({
    mutationFn: () => api.post(`/api/receipts/${r.id}/dismiss`),
    onSuccess: () => {
      refresh();
      onDone();
    },
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 12 }}>
      {r.note && <p className="eyebrow" style={{ margin: 0 }}>{r.note}</p>}

      {r.candidates.length > 0 ? (
        <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <legend className="label" style={{ paddingBottom: 6 }}>
            {r.candidates.length === 1 ? 'Matching charge' : 'Which charge is it?'}
          </legend>
          {r.candidates.map((c) => (
            <label key={c.transactionId} className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', cursor: 'pointer', borderColor: c.transactionId === txnId ? 'var(--green)' : undefined }}>
              <input type="radio" name={`cand-${r.id}`} checked={c.transactionId === txnId} onChange={() => setTxnId(c.transactionId)} />
              <span style={{ flex: 1 }}>
                <strong>{c.payeeName}</strong>
                <br />
                <span className="eyebrow">
                  {dayLabel(c.date)} · {c.accountName}
                  {c.kind === 'tip' && ` · ${money(c.amount + r.totalCents)} more than the receipt, likely a tip`}
                </span>
              </span>
              <span className="amount">{money(c.amount)}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="eyebrow" style={{ margin: 0 }}>
          No charge for {money(r.totalCents)} has shown up yet. It usually posts within a few days; this page checks again automatically.
        </p>
      )}

      {byItem ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span className="label">Items</span>
          {r.items.map((it, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(140px, 46%)', gap: 10, alignItems: 'center' }}>
              <span>
                {it.name}
                {it.quantity > 1 ? ` ×${it.quantity}` : ''}
                <br />
                <span className="eyebrow">{money(it.priceCents)}</span>
              </span>
              <JarButton
                label={`Jar for ${it.name}`}
                value={itemCats[i]}
                onChange={(id) => setItemCats((cs) => cs.map((c, j) => (j === i ? id : c)))}
                amount={-(charge ? allocate(charge.amount < 0 ? -charge.amount : charge.amount, r.items.map((x) => x.priceCents))[i] : it.priceCents)}
                month={r.orderDate.slice(0, 7)}
                title={it.name}
                subtitle={`${r.merchant} · ${money(it.priceCents)}`}
              />
            </div>
          ))}
          {r.totalCents !== r.items.reduce((a, i) => a + i.priceCents, 0) && (
            <span className="eyebrow">Tax, shipping and discounts are shared across items by price.</span>
          )}
        </div>
      ) : (
        <div className="field">
          <span>Jar</span>
          <JarButton
            label="Jar"
            value={wholeCat}
            onChange={setWholeCat}
            amount={charge?.amount ?? -r.totalCents}
            month={(charge?.date ?? r.orderDate).slice(0, 7)}
            title={r.merchant}
            subtitle={dayLabel(r.orderDate)}
          />
        </div>
      )}

      {preview.length > 0 && (
        <div className="hero" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
          <span className="eyebrow">Will be saved as {preview.length === 1 ? 'one jar' : `a split across ${preview.length} jars`}</span>
          {preview.map((p) => (
            <div key={p.id} className="spread">
              <span>{names.get(p.id) ?? '…'}</span>
              <span className="amount">{money(p.amount)}</span>
            </div>
          ))}
        </div>
      )}

      {(apply.error || dismiss.error) && <p className="error">{((apply.error || dismiss.error) as Error).message}</p>}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={!charge || preview.length === 0 || apply.isPending} onClick={() => apply.mutate()}>
          {apply.isPending ? 'Saving…' : preview.length > 1 ? `Split into ${preview.length} jars` : 'Save to jar'}
        </button>
        <button className="btn" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
          Hide receipt
        </button>
      </div>
    </div>
  );
}

export function ReceiptsPage() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('todo');
  const [open, setOpen] = useState<string | null>(params.get('open'));
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me'), staleTime: 600_000 });
  const { data, isLoading, error } = useQuery({ queryKey: ['receipts'], queryFn: () => api.get<Receipt[]>('/api/receipts'), refetchInterval: 60_000 });
  const rematch = useMutation({
    mutationFn: () => api.post('/api/receipts/rematch'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['receipts'] }),
  });

  const all = data ?? [];
  const current = FILTERS.find((f) => f.id === filter)!;
  const shown = all.filter(current.test);
  const latest = all.reduce<string | null>((m, r) => (!m || r.receivedAt > m ? r.receivedAt : m), null);

  return (
    <>
      <div className="spread">
        <h1>Receipts</h1>
        <button className="icon-btn" aria-label="Look for matching charges again" disabled={rematch.isPending} onClick={() => rematch.mutate()}>
          <Icon name="refresh" size={18} />
        </button>
      </div>
      <p className="eyebrow" style={{ margin: 0 }}>
        Your agent sends receipts from your inboxes. {latest ? `Last one arrived ${dayLabel(latest.slice(0, 10)).toLowerCase()}.` : 'None have arrived yet.'}
      </p>

      <div className="row" role="tablist" aria-label="Filter receipts" style={{ flexWrap: 'wrap' }}>
        {FILTERS.map((f) => {
          const count = all.filter(f.test).length;
          return (
            <button key={f.id} role="tab" aria-selected={filter === f.id} className={`btn small ${filter === f.id ? 'primary' : ''}`} onClick={() => setFilter(f.id)}>
              {f.label} · {count}
            </button>
          );
        })}
      </div>

      {error && <p className="error">Couldn’t load receipts: {(error as Error).message}</p>}
      {isLoading && <p className="empty">Loading receipts…</p>}
      {data && shown.length === 0 && (
        <p className="empty">{filter === 'todo' ? 'Nothing to confirm. Nice.' : filter === 'waiting' ? 'No receipts waiting for a charge.' : 'No receipts saved yet.'}</p>
      )}

      {shown.map((r) => (
        <section key={r.id} className="card">
          <button
            onClick={() => setOpen(open === r.id ? null : r.id)}
            aria-expanded={open === r.id}
            style={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 12, width: '100%' }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong style={{ fontSize: 16 }}>{r.merchant}</strong>
              <br />
              <span className="eyebrow">
                {dayLabel(r.orderDate)}
                {r.items.length > 0 ? ` · ${r.items.length} item${r.items.length > 1 ? 's' : ''}` : ' · total only'}
                {r.inboxOwner ? (r.inboxOwner === me.data?.email ? ' · your inbox' : ` · ${r.inboxOwner.split('@')[0]}’s inbox`) : ''}
              </span>
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
              <span className="amount">{money(r.totalCents)}</span>
              <span className={`pill ${r.status}`}>{STATUS_TEXT[r.status]}</span>
            </span>
          </button>
          {open === r.id && r.status !== 'applied' && <ReceiptDetail r={r} onDone={() => setOpen(null)} />}
          {open === r.id && r.status === 'applied' && (
            <p className="eyebrow" style={{ marginBottom: 0 }}>Saved to Actual. Edit the transaction there if anything needs changing.</p>
          )}
        </section>
      ))}
    </>
  );
}
