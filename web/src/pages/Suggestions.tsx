import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { api } from '../lib/api';
import { parseCents } from '../lib/budget';
import { dayLabel } from '../lib/format';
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

function Card({ s }: { s: SuggestionView }) {
  const change = useAdminChange();
  const target = s.payload.target as Target | null | undefined;
  const editable = !!target;
  const [editing, setEditing] = useState(false);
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
        <button
          className="btn primary small"
          style={{ flex: 1, ...(destructive ? { background: 'var(--over)', borderColor: 'var(--over)' } : {}) }}
          disabled={change.isPending || (editing && !parseCents(amount))}
          onClick={accept}
        >
          {s.kind === 'create_jar' ? 'Create jar' : destructive ? 'Delete' : 'Accept'}
        </button>
        {editable && !editing && (
          <button className="btn small" onClick={() => setEditing(true)}>
            Change amount
          </button>
        )}
        <button
          className="btn small"
          style={{ border: 'none' }}
          disabled={change.isPending}
          onClick={() => change.mutate({ run: () => api.post(`/api/suggestions/${s.id}/dismiss`), message: 'Dismissed.' })}
        >
          Not now
        </button>
      </div>
    </article>
  );
}

export function SuggestionsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['suggestions', 'open'], queryFn: () => api.get<SuggestionView[]>('/api/suggestions?status=open') });
  const change = useAdminChange();
  const open = data ?? [];
  // "Accept all" skips deletions: those always get a deliberate tap.
  const safe = open.filter((s) => s.kind !== 'delete_jar' && s.kind !== 'delete_group');

  return (
    <>
      <div className="row">
        <Link className="icon-btn" aria-label="Back to Manage jars" to="/manage">
          <Icon name="left" size={18} />
        </Link>
        <h1 style={{ fontSize: 28 }}>Suggestions</h1>
      </div>
      <p className="eyebrow" style={{ margin: 0 }}>
        From your agent. Nothing changes in your budget until you accept.
      </p>
      {isLoading && <p className="empty">Loading…</p>}
      {data && open.length === 0 && <p className="empty">No suggestions waiting.</p>}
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
