import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { JarPicker } from '../components/JarPicker';
import { api, type Txn } from '../lib/api';
import { useCategorize } from '../lib/categorize';
import { currentMonth, dayLabel, money } from '../lib/format';
import { useJars, type JarInfo } from '../lib/jars';

/** Jar info for the toast; balances only apply to the month being shown on the Jars screen. */
function jarLookup(txn: Txn | null, jars: JarInfo[]) {
  return (id: string): JarInfo | undefined => {
    const j = jars.find((x) => x.id === id);
    if (!j || !txn) return j;
    return txn.date.slice(0, 7) === currentMonth() ? j : { ...j, balance: null };
  };
}

function NeedsCategory({ t, onChoose, jarFor }: { t: Txn; onChoose: () => void; jarFor: (id: string) => JarInfo | undefined }) {
  const categorize = useCategorize();
  const qc = useQueryClient();
  const toast = useToast();
  const agentJar = t.agentSuggestion ? jarFor(t.agentSuggestion.categoryId) : undefined;
  const suggested = !agentJar && t.suggestion ? jarFor(t.suggestion.id) : undefined;
  const acceptAgent = useMutation({
    mutationFn: () => api.post(`/api/suggestions/${t.agentSuggestion!.suggestionId}/accept`),
    onSuccess: () => {
      for (const k of ['transactions', 'month', 'suggestions']) void qc.invalidateQueries({ queryKey: [k] });
      toast(`Saved in ${agentJar?.name ?? 'that jar'}.`);
    },
    onError: (e) => toast(`Couldn’t save: ${(e as Error).message}`),
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: 'var(--bw-line) solid var(--warm-line)' }}>
      <div className="spread">
        <span style={{ fontWeight: 600 }}>{t.payeeName || 'Unknown payee'}</span>
        <span className="amount">{money(t.amount)}</span>
      </div>
      <span style={{ fontSize: 12, color: 'var(--muted)', marginTop: -6 }}>
        {dayLabel(t.date)} · {t.accountName}
      </span>
      {agentJar && t.agentSuggestion && !t.receipt && (
        <span className="eyebrow" style={{ fontSize: 12 }}>
          Your agent suggests <strong style={{ color: 'var(--ink)' }}>{agentJar.name}</strong>: {t.agentSuggestion.reason}
        </span>
      )}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {t.receipt ? (
          <Link className="btn primary small" to={`/receipts?open=${encodeURIComponent(t.receipt.id)}`}>
            {t.receipt.linked ? `File with the ${t.receipt.merchant} receipt` : `Check the ${t.receipt.merchant} receipt`}
          </Link>
        ) : agentJar ? (
          <button className="btn primary small" disabled={acceptAgent.isPending} onClick={() => acceptAgent.mutate()}>
            {agentJar.name}
          </button>
        ) : (
          suggested && (
            <button className="btn primary small" disabled={categorize.isPending} onClick={() => categorize.mutate({ txn: t, jar: suggested })}>
              {suggested.name}
            </button>
          )
        )}
        <button className="btn small" onClick={onChoose}>
          {t.receipt || suggested || agentJar ? 'Another jar' : 'Choose a jar'}
        </button>
      </div>
    </div>
  );
}

export function ActivityPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<Txn | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ['transactions'], queryFn: () => api.get<Txn[]>('/api/transactions?days=45') });
  const { jars } = useJars(currentMonth());
  const categorize = useCategorize();

  const needs = (data ?? []).filter((t) => t.needsCategory);
  const days = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = (data ?? []).filter(
      (t) =>
        !q ||
        t.payeeName.toLowerCase().includes(q) ||
        (t.categoryName ?? '').toLowerCase().includes(q) ||
        t.notes.toLowerCase().includes(q) ||
        money(t.amount).includes(q),
    );
    const groups = new Map<string, Txn[]>();
    for (const t of shown) groups.set(t.date, [...(groups.get(t.date) ?? []), t]);
    return [...groups.entries()];
  }, [data, query]);

  const jarFor = (t: Txn) => jarLookup(t, jars);

  return (
    <>
      <h1>Activity</h1>
      <label className="search">
        <Icon name="search" size={18} />
        <span className="sr-only">Search purchases</span>
        <input placeholder="Search purchases" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>

      {error && <p className="error">Couldn’t load purchases: {(error as Error).message}</p>}
      {isLoading && <p className="empty">Loading purchases…</p>}

      {needs.length > 0 && !query && (
        <section className="card warm" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2>Which jar did {needs.length === 1 ? 'this' : 'these'} come from?</h2>
          {needs.slice(0, 5).map((t) => (
            <NeedsCategory key={t.id} t={t} onChoose={() => setPicking(t)} jarFor={jarFor(t)} />
          ))}
          {needs.length > 5 && <span className="eyebrow">and {needs.length - 5} more below</span>}
        </section>
      )}

      {days.map(([date, txns]) => (
        <section key={date}>
          <h2 className="label" style={{ paddingBottom: 4 }}>
            {dayLabel(date)}
          </h2>
          <div className="list">
            {txns.map((t) => {
              const editable = !t.isSplit && !t.isTransfer;
              const body = (
                <>
                  <span
                    className="tag"
                    style={{ background: t.needsCategory ? 'var(--over-dash)' : t.amount > 0 ? 'var(--fill-honey)' : 'var(--fill-sage)' }}
                    title={t.cleared ? 'Cleared' : 'Not cleared yet'}
                  />
                  <span className="body">
                    <span className="title">
                      {t.payeeName || 'Unknown payee'}
                      {t.receipt?.linked && (
                        <span className="receipt-mark" title={`${t.receipt.merchant} receipt`}>
                          <Icon name="receipt" size={13} />
                          <span className="sr-only">has a receipt</span>
                        </span>
                      )}
                    </span>
                    <span className="sub">
                      {t.isTransfer ? 'Transfer' : (t.categoryName ?? (t.amount > 0 ? 'Income, not yet in a jar' : 'Needs a jar'))} · {t.accountName}
                      {t.cleared ? '' : ' · pending'}
                    </span>
                  </span>
                  <span className={`amount ${t.amount > 0 ? 'in' : ''}`}>{money(t.amount, { sign: true })}</span>
                </>
              );
              return editable ? (
                <button key={t.id} className="list-row clickable" onClick={() => setPicking(t)} aria-label={`${t.payeeName}, ${money(t.amount)}: change jar`}>
                  {body}
                </button>
              ) : (
                <div key={t.id} className="list-row">
                  {body}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {data && days.length === 0 && <p className="empty">Nothing here{query ? ' matches that search' : ' yet'}.</p>}

      <JarPicker
        open={!!picking}
        onClose={() => setPicking(null)}
        onPick={(jar) => {
          if (!picking) return;
          const j = jarFor(picking)(jar.id) ?? jar;
          categorize.mutate({ txn: picking, jar: j });
          setPicking(null);
        }}
        title={picking?.payeeName || 'Unknown payee'}
        subtitle={picking ? `${dayLabel(picking.date)} · ${picking.accountName}` : undefined}
        amount={picking?.amount ?? 0}
        month={(picking?.date ?? currentMonth()).slice(0, 7)}
        suggestion={picking?.suggestion}
        payeeName={picking?.payeeName}
        selectedId={picking?.categoryId}
        filedIn={picking ? { jarId: picking.categoryId, amount: picking.amount } : null}
        footer={
          picking && picking.amount < 0 ? (
            <button className="btn" onClick={() => navigate(`/split/${encodeURIComponent(picking.id)}`)}>
              <Icon name="split" size={18} />
              Split across jars
            </button>
          ) : undefined
        }
      />
    </>
  );
}
