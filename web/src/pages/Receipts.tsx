import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { JarButton } from '../components/JarButton';
import { JarPicker } from '../components/JarPicker';
import { useToast } from '../components/Toast';
import { useCategoryGroups } from '../lib/jars';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { api, type Candidate, type Me, type Receipt } from '../lib/api';
import { allocate, dayLabel, money } from '../lib/format';

const STATUS_TEXT: Record<Receipt['status'], string> = {
  matched: 'Linked, ready to file',
  review: 'Check the match',
  unmatched: 'Waiting for the charge',
  applied: 'Done',
  dismissed: 'Hidden',
};

const LINKED_BY: Record<NonNullable<Receipt['linkSource']>, string> = {
  auto: 'Linked automatically',
  person: 'Linked by you',
  agent: 'Linked by your agent',
};

function LinkSheet({ r, open, onClose, onLinked }: { r: Receipt; open: boolean; onClose: () => void; onLinked: () => void }) {
  const [q, setQ] = useState('');
  const list = useQuery({
    queryKey: ['linkable', r.id, q],
    queryFn: () => api.get<(Candidate & { exact: boolean })[]>(`/api/receipts/${r.id}/linkable?q=${encodeURIComponent(q)}`),
    enabled: open,
  });
  const link = useMutation({
    mutationFn: (transactionId: string) => api.post(`/api/receipts/${r.id}/link`, { transactionId }),
    onSuccess: () => {
      onLinked();
      onClose();
    },
  });
  return (
    <Sheet open={open} onClose={onClose} label={`Link the ${r.merchant} receipt`}>
      <p className="eyebrow" style={{ marginTop: 0 }}>
        {r.merchant}, {money(r.totalCents)}, ordered {dayLabel(r.orderDate)}. Purchases near that date, closest first. A purchase can have only one receipt.
      </p>
      <label className="search">
        <Icon name="search" size={16} />
        <input data-autofocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search payee or amount" aria-label="Search purchases" />
      </label>
      {link.error && <p className="error">{(link.error as Error).message}</p>}
      {list.isLoading && <p className="empty">Loading purchases…</p>}
      {list.data?.length === 0 && <p className="empty">No purchases to link{q ? ' match that search' : ' near that date'}.</p>}
      <div>
        {list.data?.map((c) => (
          <button key={c.transactionId} className="link-row" disabled={link.isPending} onClick={() => link.mutate(c.transactionId)}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong>{c.payeeName || 'Unknown payee'}</strong>
              <br />
              <span className="eyebrow">
                {dayLabel(c.date)} · {c.accountName}
              </span>
            </span>
            {c.exact && <span className="same-amount">Same amount</span>}
            <span className="amount">{money(c.amount)}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

const FILTERS = [
  { id: 'todo', label: 'Needs you', test: (r: Receipt) => r.status === 'matched' || r.status === 'review' },
  { id: 'waiting', label: 'Waiting', test: (r: Receipt) => r.status === 'unmatched' },
  { id: 'done', label: 'Done', test: (r: Receipt) => r.status === 'applied' },
] as const;

function ReceiptDetail({ r, onDone }: { r: Receipt; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: groups } = useCategoryGroups();
  const names = useMemo(() => new Map((groups ?? []).flatMap((g) => g.categories.map((c) => [c.id, c.name] as const))), [groups]);
  const linked = r.transaction;
  const [txnId, setTxnId] = useState(linked?.transactionId ?? r.candidates[0]?.transactionId ?? '');
  const [linking, setLinking] = useState(false);
  const [pickingAll, setPickingAll] = useState(false);
  const [itemCats, setItemCats] = useState<string[]>(r.items.map((i) => i.suggestedCategoryId ?? ''));
  const [wholeCat, setWholeCat] = useState('');

  useEffect(() => {
    setTxnId(linked?.transactionId ?? r.candidates[0]?.transactionId ?? '');
  }, [linked?.transactionId, r.candidates]);
  const charge = linked ?? r.candidates.find((c) => c.transactionId === txnId);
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
    void qc.invalidateQueries({ queryKey: ['linkable'] });
  };
  const apply = useMutation({
    mutationFn: () =>
      api.post(`/api/receipts/${r.id}/apply`, {
        ...(linked ? {} : { transactionId: txnId }),
        ...(byItem ? { itemCategories: itemCats } : { categoryId: wholeCat }),
      }),
    onSuccess: () => {
      refresh();
      onDone();
    },
  });
  const unlink = useMutation({
    mutationFn: () => api.post(`/api/receipts/${r.id}/unlink`),
    onSuccess: refresh,
  });
  const restore = useMutation({
    mutationFn: () => api.post(`/api/receipts/${r.id}/restore`),
    onSuccess: () => {
      refresh();
      toast(`Restored ${r.merchant} receipt.`);
    },
    onError: (e) => toast(`Couldn’t restore: ${(e as Error).message}`),
  });
  const dismiss = useMutation({
    mutationFn: () => api.post(`/api/receipts/${r.id}/dismiss`),
    onSuccess: () => {
      refresh();
      onDone();
      toast(`Hid ${r.merchant} receipt.`, () => restore.mutate());
    },
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 12 }}>
      {r.note && <p className="eyebrow" style={{ margin: 0 }}>{r.note}</p>}

      {linked ? (
        <div className="link-card">
          <div className="spread">
            <span className="label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Icon name="receipt" size={14} /> Linked to this purchase
            </span>
            <span className="eyebrow">{r.linkSource ? LINKED_BY[r.linkSource] : ''}</span>
          </div>
          <div className="spread">
            <span>
              <strong>{linked.payeeName || 'Unknown payee'}</strong>
              <br />
              <span className="eyebrow">
                {dayLabel(linked.date)} · {linked.accountName}
                {-linked.amount > r.totalCents && ` · ${money(-linked.amount - r.totalCents)} more than the receipt, likely a tip`}
              </span>
            </span>
            <span className="amount">{money(linked.amount)}</span>
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn small" disabled={unlink.isPending} onClick={() => unlink.mutate()}>
              Not this purchase
            </button>
            <button className="btn small" onClick={() => setLinking(true)}>
              Link a different purchase…
            </button>
          </div>
        </div>
      ) : r.candidates.length > 0 ? (
        <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <legend className="label" style={{ paddingBottom: 6 }}>
            {r.candidates.length === 1 ? 'Possible purchase' : 'Which purchase is it?'}
          </legend>
          {r.candidates.map((c) => (
            <label key={c.transactionId} className="card" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', cursor: 'pointer', borderColor: c.transactionId === txnId ? 'var(--green)' : undefined }}>
              <input type="radio" name={`cand-${r.id}`} checked={c.transactionId === txnId} onChange={() => setTxnId(c.transactionId)} />
              <span style={{ flex: 1 }}>
                <strong>{c.payeeName}</strong>
                <br />
                <span className="eyebrow">
                  {dayLabel(c.date)} · {c.accountName}
                  {c.kind === 'tip' && ` · ${money(-c.amount - r.totalCents)} more than the receipt, likely a tip`}
                </span>
              </span>
              <span className="amount">{money(c.amount)}</span>
            </label>
          ))}
          <button className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setLinking(true)}>
            None of these, pick another…
          </button>
        </fieldset>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
          <p className="eyebrow" style={{ margin: 0 }}>
            No purchase for {money(r.totalCents)} has shown up yet. It usually posts within a few days; this page checks again automatically.
          </p>
          <button className="btn small" onClick={() => setLinking(true)}>
            Link a purchase…
          </button>
        </div>
      )}
      <LinkSheet r={r} open={linking} onClose={() => setLinking(false)} onLinked={refresh} />

      {byItem ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="spread">
            <span className="label">Items</span>
            {r.items.length > 1 && (
              <button
                type="button"
                className="btn small"
                style={{ border: 'none', padding: '0 6px', minHeight: 32, color: 'var(--green)' }}
                onClick={() => setPickingAll(true)}
              >
                Put all in one jar…
              </button>
            )}
          </div>
          <JarPicker
            open={pickingAll}
            onClose={() => setPickingAll(false)}
            onPick={(j) => {
              setItemCats(r.items.map(() => j.id));
              setPickingAll(false);
            }}
            title={`All ${r.items.length} ${r.merchant} items`}
            subtitle={dayLabel(r.orderDate)}
            amount={charge?.amount ?? -r.totalCents}
            month={(charge?.date ?? r.orderDate).slice(0, 7)}
          />
          {r.items.map((it, i) => (
            <div key={i} className="receipt-item-row">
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

      {(apply.error || dismiss.error || unlink.error) && <p className="error">{((apply.error || dismiss.error || unlink.error) as Error).message}</p>}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="btn primary" disabled={!charge || preview.length === 0 || apply.isPending} onClick={() => apply.mutate()}>
          {apply.isPending ? 'Saving…' : preview.length > 1 ? `Split into ${preview.length} jars` : 'Save to jar'}
        </button>
        <button type="button" className="btn" disabled={dismiss.isPending} onClick={() => dismiss.mutate()}>
          Hide receipt
        </button>
      </div>
      {!charge ? (
        <span className="eyebrow">Link a purchase above before saving.</span>
      ) : preview.length === 0 ? (
        <span className="eyebrow">{byItem ? 'Choose a jar for every item to save.' : 'Choose a jar above to save.'}</span>
      ) : null}
    </div>
  );
}

export function ReceiptsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [params] = useSearchParams();
  const openParam = params.get('open');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('todo');
  const [open, setOpen] = useState<string | null>(openParam);
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me'), staleTime: 600_000 });
  const { data, isLoading, error } = useQuery({ queryKey: ['receipts'], queryFn: () => api.get<Receipt[]>('/api/receipts'), refetchInterval: 60_000 });
  const rematch = useMutation({
    mutationFn: () => api.post('/api/receipts/rematch'),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['receipts'] });
      toast('Checked for matching charges.');
    },
    onError: (e) => toast(`Couldn’t check matches: ${(e as Error).message}`),
  });

  useEffect(() => {
    if (!openParam || !data) return;
    const target = data.find((r) => r.id === openParam);
    if (!target) return;
    const tab = FILTERS.find((f) => f.test(target));
    if (tab) setFilter(tab.id);
    setOpen(target.id);
  }, [openParam, data]);

  const all = data ?? [];
  const current = FILTERS.find((f) => f.id === filter)!;
  const shown = all.filter(current.test);
  const latest = all.reduce<string | null>((m, r) => (!m || r.receivedAt > m ? r.receivedAt : m), null);

  return (
    <>
      <div className="spread">
        <h1>Receipts</h1>
        <button type="button" className="icon-btn" aria-label="Look for matching charges again" disabled={rematch.isPending} onClick={() => rematch.mutate()}>
          <Icon name="refresh" size={18} />
        </button>
      </div>
      <p className="eyebrow" style={{ margin: 0 }}>
        Your agent sends receipts from your inboxes. {latest ? `Last one arrived ${dayLabel(latest.slice(0, 10)).toLowerCase()}.` : 'None have arrived yet.'}
      </p>

      <div className="row" role="group" aria-label="Filter receipts" style={{ flexWrap: 'wrap' }}>
        {FILTERS.map((f) => {
          const count = all.filter(f.test).length;
          return (
            <button type="button" key={f.id} aria-pressed={filter === f.id} className={`btn small ${filter === f.id ? 'primary' : ''}`} onClick={() => setFilter(f.id)}>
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
            type="button"
            className="card-toggle"
            onClick={() => setOpen(open === r.id ? null : r.id)}
            aria-expanded={open === r.id}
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
            <span className="chev" aria-hidden="true">
              <Icon name="chevron" size={16} />
            </span>
          </button>
          {open === r.id && r.status !== 'applied' && <ReceiptDetail r={r} onDone={() => setOpen(null)} />}
          {open === r.id && r.status === 'applied' && (
            <p className="eyebrow" style={{ marginBottom: 0 }}>
              Filed with {r.transaction ? `${r.transaction.payeeName} on ${dayLabel(r.transaction.date).toLowerCase()}` : 'its purchase'}. Edit the purchase in Activity if anything needs changing.
            </p>
          )}
        </section>
      ))}
    </>
  );
}
