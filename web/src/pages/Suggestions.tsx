import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import { parseCents } from '../lib/budget';
import { dayLabel, money } from '../lib/format';
import { useCategoryGroups } from '../lib/jars';
import { useToast } from '../components/Toast';
import { useAdminChange, type SuggestionView, type Target } from '../lib/manage';

const KIND_LABEL: Record<string, string> = {
  set_target: 'Target change',
  create_jar: 'New jar',
  rename_jar: 'Rename jar',
  move_jar: 'Move jar',
  hide_jar: 'Hide or show jar',
  delete_jar: 'Delete jar',
  create_group: 'New group',
  rename_group: 'Rename group',
  delete_group: 'Delete group',
};

type Results = { results: { id: string; ok: boolean; error?: string }[] };

/** One card for a batch of "file this purchase in that jar" suggestions. */
function BatchCard({ items }: { items: SuggestionView[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: groups } = useCategoryGroups();
  const names = useMemo(() => new Map((groups ?? []).flatMap((g) => g.categories.map((c) => [c.id, c.name] as const))), [groups]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(items.map((s) => s.id)));
  const [failed, setFailed] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    setPicked((prev) => new Set(items.map((s) => s.id).filter((id) => prev.has(id))));
  }, [items]);
  const chosen = items.filter((s) => picked.has(s.id));
  const allPicked = chosen.length === items.length && items.length > 0;
  const refresh = () => {
    for (const k of ['suggestions', 'transactions', 'month']) void qc.invalidateQueries({ queryKey: [k] });
  };
  const accept = useMutation({
    mutationFn: () => api.post<Results>('/api/suggestions/accept-many', { ids: chosen.map((s) => s.id) }),
    onSuccess: ({ results }) => {
      const bad = results.filter((r) => !r.ok);
      setFailed(new Map(bad.map((r) => [r.id, r.error ?? 'Couldn’t file this one'])));
      const ok = results.length - bad.length;
      toast(bad.length ? `Filed ${ok}. ${bad.length} couldn’t be filed.` : `Filed ${ok} purchase${ok === 1 ? '' : 's'}.`);
      refresh();
    },
    onError: (e) => toast(`Couldn’t save: ${(e as Error).message}`),
  });
  const dismiss = useMutation({
    mutationFn: () => api.post('/api/suggestions/dismiss-many', { ids: chosen.map((s) => s.id) }),
    onSuccess: () => {
      toast('Dismissed.');
      refresh();
    },
  });
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const reason = items[0].batchReason;

  return (
    <article className="card suggestion">
      <div className="spread">
        <span className="label" style={{ fontSize: 11 }}>File purchases</span>
        <span className="eyebrow">{dayLabel(items[0].createdAt.slice(0, 10))}</span>
      </div>
      <div className="spread">
        <strong style={{ fontSize: 17, lineHeight: 1.3 }}>
          File {items.length} purchase{items.length === 1 ? '' : 's'} in jars
        </strong>
        {items.length > 1 && (
          <button
            type="button"
            className="btn small"
            style={{ border: 'none', padding: '0 6px', minHeight: 32, color: 'var(--green)' }}
            onClick={() => setPicked(allPicked ? new Set() : new Set(items.map((s) => s.id)))}
          >
            {allPicked ? 'Clear all' : 'Select all'}
          </button>
        )}
      </div>
      {reason && <p style={{ margin: 0, lineHeight: 1.45 }}>{reason}</p>}
      <div>
        {items.map((s) => {
          const p = s.payload as { categoryId: string; payeeName: string; amount: number; date: string };
          const why = s.reason && s.reason !== reason ? s.reason : null;
          return (
            <label key={s.id} className="batch-row">
              <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="spread">
                  <strong>{p.payeeName || 'Unknown payee'}</strong>
                  <span className="amount">{money(p.amount)}</span>
                </span>
                <span className="eyebrow">
                  {dayLabel(p.date)} → <strong style={{ color: 'var(--ink)' }}>{names.get(p.categoryId) ?? '…'}</strong>
                  {why && ` · ${why}`}
                </span>
                {failed.get(s.id) && (
                  <>
                    <br />
                    <span className="error" style={{ fontSize: 12 }}>{failed.get(s.id)}</span>
                  </>
                )}
              </span>
            </label>
          );
        })}
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="btn primary small" style={{ flex: '1 1 160px', whiteSpace: 'nowrap' }} disabled={chosen.length === 0 || accept.isPending} onClick={() => accept.mutate()}>
          {accept.isPending ? 'Filing…' : chosen.length === items.length ? `Accept all ${items.length}` : `Accept ${chosen.length} selected`}
        </button>
        <button type="button" className="btn small" style={{ border: 'none', whiteSpace: 'nowrap' }} disabled={chosen.length === 0 || dismiss.isPending} onClick={() => dismiss.mutate()}>
          {chosen.length === items.length ? 'Dismiss all' : `Dismiss ${chosen.length}`}
        </button>
      </div>
    </article>
  );
}

function Card({ s }: { s: SuggestionView }) {
  const change = useAdminChange();
  const target = s.payload.target as Target | null | undefined;
  const editable = !!target;
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [amount, setAmount] = useState(target ? (target.amount / 100).toFixed(target.amount % 100 ? 2 : 0) : '');
  const destructive = s.kind === 'delete_jar' || s.kind === 'delete_group';

  const accept = () => {
    const override = editing && target ? { target: { ...target, amount: parseCents(amount) } } : undefined;
    change.mutate({ run: () => api.post(`/api/suggestions/${s.id}/accept`, override ? { override } : {}), message: `Done: ${s.summary}.` });
  };

  return (
    <article className="card suggestion" style={{ borderColor: destructive ? 'var(--over)' : undefined }}>
      <div className="spread">
        <span className="label" style={{ fontSize: 11 }}>{KIND_LABEL[s.kind] ?? s.kind}</span>
        <span className="eyebrow">{dayLabel(s.createdAt.slice(0, 10))}</span>
      </div>
      {s.kind === 'set_target' ? (
        <div className="spread" style={{ alignItems: 'baseline' }}>
          <strong style={{ fontSize: 18 }}>{s.jarName ?? 'A jar'}</strong>
          <span style={{ textAlign: 'right' }}>
            {s.currentTarget && s.currentTarget !== 'No target' && <span className="eyebrow" style={{ textDecoration: 'line-through' }}>{s.currentTarget}</span>}{' '}
            <strong>{s.proposedTarget}</strong>
          </span>
        </div>
      ) : (
        <strong style={{ fontSize: 17, lineHeight: 1.3 }}>{s.summary}</strong>
      )}
      <p style={{ margin: 0, lineHeight: 1.45 }}>{s.reason}</p>
      {editing && editable && (
        <label className="money-input" style={{ width: '100%' }}>
          <span style={{ color: 'var(--muted)' }}>$</span>
          <span className="sr-only">Target amount</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </label>
      )}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {destructive && !confirmDelete ? (
          <button
            type="button"
            className="btn small"
            style={{ flex: '1 1 130px', borderColor: 'var(--over)', color: 'var(--over)', whiteSpace: 'nowrap' }}
            disabled={change.isPending}
            onClick={() => setConfirmDelete(true)}
          >
            Delete…
          </button>
        ) : (
          <button
            type="button"
            className="btn primary small"
            style={{ flex: '1 1 130px', whiteSpace: 'nowrap', ...(destructive ? { background: 'var(--over)', borderColor: 'var(--over)', color: 'var(--on-danger)' } : {}) }}
            disabled={change.isPending || (editing && !parseCents(amount))}
            onClick={accept}
          >
            {s.kind === 'create_jar' ? 'Create jar' : destructive ? 'Confirm delete' : 'Accept'}
          </button>
        )}
        {editable && !editing && (
          <button type="button" className="btn small" style={{ whiteSpace: 'nowrap' }} onClick={() => setEditing(true)}>
            Change amount
          </button>
        )}
        <button
          type="button"
          className="btn small"
          style={{ border: 'none', whiteSpace: 'nowrap' }}
          disabled={change.isPending}
          onClick={() =>
            confirmDelete
              ? setConfirmDelete(false)
              : change.mutate({ run: () => api.post(`/api/suggestions/${s.id}/dismiss`), message: 'Dismissed.' })
          }
        >
          {confirmDelete ? 'Cancel' : 'Dismiss'}
        </button>
      </div>
    </article>
  );
}

export function SuggestionsPage() {
  const navigate = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ['suggestions', 'open'], queryFn: () => api.get<SuggestionView[]>('/api/suggestions?status=open') });
  const change = useAdminChange();
  const all = data ?? [];
  const open = all.filter((s) => s.kind !== 'categorize');
  const batches = useMemo(() => {
    const m = new Map<string, SuggestionView[]>();
    for (const s of all) if (s.kind === 'categorize') m.set(s.batchId ?? s.id, [...(m.get(s.batchId ?? s.id) ?? []), s]);
    return [...m.entries()];
  }, [all]);
  // "Accept all" skips deletions (those always get a deliberate tap); purchase batches have their own button.
  const safe = open.filter((s) => s.kind !== 'delete_jar' && s.kind !== 'delete_group');

  return (
    <>
      <div className="row">
        <button type="button" className="icon-btn" aria-label="Back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
          <Icon name="left" size={18} />
        </button>
        <h1 style={{ fontSize: 28 }}>Suggestions</h1>
      </div>
      <p className="eyebrow" style={{ margin: 0 }}>
        From your agent. Nothing changes in your budget until you accept.
      </p>
      {isLoading && <p className="empty">Loading…</p>}
      {data && all.length === 0 && <p className="empty">No suggestions waiting.</p>}
      {batches.map(([id, items]) => (
        <BatchCard key={id} items={items} />
      ))}
      {open.map((s) => (
        <Card key={s.id} s={s} />
      ))}
      {safe.length > 1 && (
        <button
          className="btn primary"
          disabled={change.isPending}
          onClick={() =>
            change.mutate({
              run: async () => {
                for (const s of safe) await api.post(`/api/suggestions/${s.id}/accept`, {});
              },
              message: `Accepted ${safe.length} suggestions.`,
            })
          }
        >
          Accept all {safe.length}
          {safe.length < open.length ? ' (not the deletions)' : ''}
        </button>
      )}
    </>
  );
}
