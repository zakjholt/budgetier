import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { JarPicker } from '../components/JarPicker';
import { TransactionSheet } from '../components/TransactionSheet';
import { api, type Account, type Txn } from '../lib/api';
import { useCategorize } from '../lib/categorize';
import { currentMonth, dayLabel, money } from '../lib/format';
import { useJars, type JarInfo } from '../lib/jars';

const DAY_STEPS = [45, 90, 180, 365] as const;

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
  const refresh = () => {
    for (const k of ['transactions', 'month', 'suggestions']) void qc.invalidateQueries({ queryKey: [k] });
  };
  const acceptAgent = useMutation({
    mutationFn: () => api.post(`/api/suggestions/${t.agentSuggestion!.suggestionId}/accept`),
    onSuccess: () => {
      refresh();
      toast(`Saved in ${agentJar?.name ?? 'that jar'}.`, () => {
        void api.patch(`/api/transactions/${t.id}`, { categoryId: t.categoryId }).then(refresh);
      });
    },
    onError: (e) => toast(`Couldn’t save: ${(e as Error).message}`),
  });
  const dismissAgent = useMutation({
    mutationFn: () => api.post(`/api/suggestions/${t.agentSuggestion!.suggestionId}/dismiss`),
    onSuccess: () => {
      refresh();
      toast('Dismissed suggestion.');
    },
    onError: (e) => toast(`Couldn’t dismiss: ${(e as Error).message}`),
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: 'var(--bw-line) solid var(--warm-line)' }}>
      <div className="spread">
        <span style={{ fontWeight: 600 }}>{t.payeeName || 'Unknown payee'}</span>
        <span className={`amount ${t.amount > 0 ? 'in' : ''}`}>{money(t.amount, { sign: t.amount > 0 })}</span>
      </div>
      <span style={{ fontSize: 12, color: 'var(--muted)', marginTop: -6 }}>
        {dayLabel(t.date)} · {t.accountName}
        {t.amount > 0 ? ' · income not yet assigned' : ''}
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
          <>
            <button type="button" className="btn primary small" disabled={acceptAgent.isPending} onClick={() => acceptAgent.mutate()}>
              {agentJar.name}
            </button>
            <button type="button" className="btn small" style={{ border: 'none' }} disabled={dismissAgent.isPending} onClick={() => dismissAgent.mutate()}>
              Dismiss
            </button>
          </>
        ) : (
          suggested && (
            <button type="button" className="btn primary small" disabled={categorize.isPending} onClick={() => categorize.mutate({ txn: t, jar: suggested })}>
              {suggested.name}
            </button>
          )
        )}
        <button type="button" className="btn small" onClick={onChoose}>
          {t.receipt ? 'Choose a jar' : suggested || agentJar ? 'Another jar' : 'Choose a jar'}
        </button>
      </div>
    </div>
  );
}

type Filter = 'all' | 'needs' | 'receipt';

export function ActivityPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const accountFilter = params.get('account') ?? '';
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [filter, setFilter] = useState<Filter>('all');
  const [daysIdx, setDaysIdx] = useState(0);
  const [showAllNeeds, setShowAllNeeds] = useState(false);
  const [picking, setPicking] = useState<Txn | null>(null);
  const [inspecting, setInspecting] = useState<Txn | null>(null);

  const daysCount = DAY_STEPS[daysIdx];
  const { data, isLoading, error } = useQuery({
    queryKey: ['transactions', daysCount],
    queryFn: () => api.get<Txn[]>(`/api/transactions?days=${daysCount}`),
  });
  const accountsQ = useQuery({
    queryKey: ['accounts'],
    queryFn: () => api.get<Account[]>('/api/accounts'),
    enabled: !!accountFilter,
  });
  const { jars } = useJars(currentMonth());
  const categorize = useCategorize();

  const sync = useMutation({
    mutationFn: () => api.post('/api/sync'),
    onSuccess: () => {
      for (const k of ['transactions', 'month', 'accounts', 'receipts', 'suggestions']) void qc.invalidateQueries({ queryKey: [k] });
      toast('Synced with Actual.');
    },
    onError: (e) => toast(`Couldn’t sync: ${(e as Error).message}`),
  });

  const accountName = accountsQ.data?.find((a) => a.id === accountFilter)?.name;
  const scoped = useMemo(
    () => (data ?? []).filter((t) => !accountFilter || t.accountId === accountFilter),
    [data, accountFilter],
  );
  const isUncat = (t: Txn) => !t.categoryId && !t.isSplit && !t.isTransfer;
  const needs = useMemo(() => scoped.filter(isUncat), [scoped]);
  const receiptCount = useMemo(() => scoped.filter((t) => !!t.receipt).length, [scoped]);

  const days = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = scoped.filter((t) => {
      if (filter === 'needs' && !isUncat(t)) return false;
      if (filter === 'receipt' && !t.receipt) return false;
      if (!q) return true;
      return (
        t.payeeName.toLowerCase().includes(q) ||
        (t.categoryName ?? '').toLowerCase().includes(q) ||
        t.accountName.toLowerCase().includes(q) ||
        t.notes.toLowerCase().includes(q) ||
        money(t.amount).includes(q)
      );
    });
    const groups = new Map<string, Txn[]>();
    for (const t of shown) groups.set(t.date, [...(groups.get(t.date) ?? []), t]);
    return [...groups.entries()];
  }, [scoped, filter, query]);

  const jarFor = (t: Txn) => jarLookup(t, jars);
  const clearAccount = () => {
    const next = new URLSearchParams(params);
    next.delete('account');
    setParams(next, { replace: true });
  };

  return (
    <>
      <div className="spread">
        <h1>Activity</h1>
        <button type="button" className="icon-btn" aria-label="Sync with Actual" disabled={sync.isPending} onClick={() => sync.mutate()}>
          <span className={sync.isPending ? 'spin' : undefined} style={{ display: 'inline-flex' }}>
            <Icon name="refresh" size={18} />
          </span>
        </button>
      </div>
      <label className="search">
        <Icon name="search" size={18} />
        <span className="sr-only">Search purchases</span>
        <input placeholder="Search purchases, jars, or notes" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <button type="button" className="icon-btn plain" style={{ width: 32, height: 32 }} aria-label="Clear search" onClick={() => setQuery('')}>
            <Icon name="close" size={16} />
          </button>
        )}
      </label>

      <div className="row" style={{ flexWrap: 'wrap' }} role="group" aria-label="Filter activity">
        <button type="button" className={`btn small ${filter === 'all' ? 'primary' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          All
        </button>
        {needs.length > 0 && (
          <button type="button" className={`btn small ${filter === 'needs' ? 'primary' : ''}`} aria-pressed={filter === 'needs'} onClick={() => setFilter('needs')}>
            Needs a jar · {needs.length}
          </button>
        )}
        {receiptCount > 0 && (
          <button type="button" className={`btn small ${filter === 'receipt' ? 'primary' : ''}`} aria-pressed={filter === 'receipt'} onClick={() => setFilter('receipt')}>
            Has receipt · {receiptCount}
          </button>
        )}
        {accountFilter && (
          <button type="button" className="btn small primary" onClick={clearAccount}>
            {accountName ?? 'Account'} ×
          </button>
        )}
      </div>

      {error && <p className="error">Couldn’t load purchases: {(error as Error).message}</p>}
      {isLoading && <p className="empty">Loading purchases…</p>}

      {needs.length > 0 && !query && filter === 'all' && (
        <section className="card warm" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2>Which jar did {needs.length === 1 ? 'this' : 'these'} come from?</h2>
          {(showAllNeeds ? needs : needs.slice(0, 3)).map((t) => (
            <NeedsCategory key={t.id} t={t} onChoose={() => setPicking(t)} jarFor={jarFor(t)} />
          ))}
          {needs.length > 3 && (
            <button type="button" className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowAllNeeds((s) => !s)}>
              {showAllNeeds ? 'Show fewer' : `Show all ${needs.length} needing a jar`}
            </button>
          )}
        </section>
      )}

      {days.map(([date, txns]) => (
        <section key={date}>
          <h2 className="label" style={{ paddingBottom: 4 }}>
            {dayLabel(date)}
          </h2>
          <div className="list">
            {txns.map((t) => (
              <button
                type="button"
                key={t.id}
                className="list-row clickable"
                onClick={() => setInspecting(t)}
                aria-label={`${t.payeeName || 'Unknown payee'}, ${money(t.amount)}: open details`}
              >
                <span
                  className="tag"
                  style={{ background: isUncat(t) ? 'var(--over-dash)' : t.amount > 0 ? 'var(--fill-honey)' : 'var(--fill-sage)' }}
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
                    {t.isTransfer ? 'Transfer' : (t.categoryName ?? (t.amount > 0 ? 'Income, not yet assigned' : 'Needs a jar'))} · {t.accountName}
                    {t.cleared ? '' : ' · pending'}
                  </span>
                </span>
                <span className={`amount ${t.amount > 0 ? 'in' : ''}`}>{money(t.amount, { sign: true })}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {data && days.length === 0 && <p className="empty">Nothing here{query || filter !== 'all' ? ' matches that filter' : ' yet'}.</p>}

      {data && daysIdx < DAY_STEPS.length - 1 && (
        <button type="button" className="btn" onClick={() => setDaysIdx((i) => Math.min(i + 1, DAY_STEPS.length - 1))}>
          Load older (showing last {daysCount} days)
        </button>
      )}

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
            <button type="button" className="btn" onClick={() => navigate(`/split/${encodeURIComponent(picking.id)}`)}>
              <Icon name="split" size={18} />
              Split across jars
            </button>
          ) : undefined
        }
      />

      <TransactionSheet transactionId={inspecting?.id ?? null} initial={inspecting} onClose={() => setInspecting(null)} />
    </>
  );
}
