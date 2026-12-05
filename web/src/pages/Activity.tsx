import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CategorySelect } from '../components/CategorySelect';
import { Icon } from '../components/Icon';
import { api, type Txn } from '../lib/api';
import { dayLabel, money } from '../lib/format';

function NeedsCategory({ t }: { t: Txn }) {
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const save = useMutation({
    mutationFn: (categoryId: string) => api.patch(`/api/transactions/${t.id}`, { categoryId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['transactions'] });
      void qc.invalidateQueries({ queryKey: ['month'] });
    },
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid #ddcfae' }}>
      <div className="spread">
        <span style={{ fontWeight: 600 }}>{t.payeeName || 'Unknown payee'}</span>
        <span className="amount">{money(t.amount)}</span>
      </div>
      <span className="sub" style={{ fontSize: 12, color: 'var(--muted)', marginTop: -6 }}>
        {dayLabel(t.date)} · {t.accountName}
      </span>
      {t.receipt && !picking ? (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Link className="btn primary small" to={`/receipts?open=${encodeURIComponent(t.receipt.id)}`}>
            Use the {t.receipt.merchant} receipt
          </Link>
          <button className="btn small" onClick={() => setPicking(true)}>
            Just pick a jar
          </button>
        </div>
      ) : picking ? (
        <CategorySelect label="sr:Jar for this purchase" value="" onChange={(id) => id && save.mutate(id)} />
      ) : (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {t.suggestion && (
            <button className="btn primary small" disabled={save.isPending} onClick={() => save.mutate(t.suggestion!.id)}>
              {t.suggestion.name}
            </button>
          )}
          <button className="btn small" onClick={() => setPicking(true)}>
            {t.suggestion ? 'Another jar' : 'Choose a jar'}
          </button>
        </div>
      )}
      {save.error && <span className="error">{(save.error as Error).message}</span>}
    </div>
  );
}

export function ActivityPage() {
  const [query, setQuery] = useState('');
  const { data, isLoading, error } = useQuery({ queryKey: ['transactions'], queryFn: () => api.get<Txn[]>('/api/transactions?days=45') });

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
            <NeedsCategory key={t.id} t={t} />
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
            {txns.map((t) => (
              <div key={t.id} className="list-row">
                <span
                  className="tag"
                  style={{ background: t.needsCategory ? 'var(--over-dash)' : t.amount > 0 ? 'var(--fill-honey)' : 'var(--fill-sage)' }}
                  title={t.cleared ? 'Cleared' : 'Not cleared yet'}
                />
                <div className="body">
                  <span className="title">{t.payeeName || 'Unknown payee'}</span>
                  <span className="sub">
                    {t.isTransfer ? 'Transfer' : (t.categoryName ?? (t.amount > 0 ? 'Income, not yet in a jar' : 'Needs a jar'))} · {t.accountName}
                    {t.cleared ? '' : ' · pending'}
                  </span>
                </div>
                <span className={`amount ${t.amount > 0 ? 'in' : ''}`}>{money(t.amount, { sign: true })}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
      {data && days.length === 0 && <p className="empty">Nothing here{query ? ' matches that search' : ' yet'}.</p>}
    </>
  );
}
