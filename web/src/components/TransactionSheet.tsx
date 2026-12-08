import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, type TxnDetail } from '../lib/api';
import { parseCents } from '../lib/budget';
import { currentMonth, dayLabel, money } from '../lib/format';
import { Icon } from './Icon';
import { JarButton } from './JarButton';
import { Sheet } from './Sheet';
import { useToast } from './Toast';

type Summary = {
  id: string;
  payeeName: string;
  amount: number;
  date: string;
  accountName: string;
  suggestion?: { id: string; name: string; count: number } | null;
};

/** Inspect a purchase (including split breakdown), refile it, edit details, or delete it. */
export function TransactionSheet({
  transactionId,
  initial,
  onClose,
}: {
  transactionId: string | null;
  initial?: Summary | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();

  const detailQ = useQuery({
    queryKey: ['txn', transactionId],
    queryFn: () => api.get<TxnDetail>(`/api/transactions/${transactionId}`),
    enabled: !!transactionId,
  });

  const txn = detailQ.data;
  const [payeeName, setPayeeName] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setEditing(false);
    setConfirmDelete(false);
  }, [transactionId]);

  useEffect(() => {
    if (!txn) return;
    setPayeeName(txn.payeeName);
    setAmountStr((Math.abs(txn.amount) / 100).toFixed(2));
    setDate(txn.date);
    setNotes(txn.notes);
  }, [txn]);

  const invalidateAll = () => {
    for (const key of ['transactions', 'month', 'jar-txns', 'accounts', 'receipts', 'suggestions']) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
    if (transactionId) void qc.invalidateQueries({ queryKey: ['txn', transactionId] });
  };

  const refile = useMutation({
    mutationFn: (categoryId: string) => api.patch(`/api/transactions/${transactionId}`, { categoryId }),
    onSuccess: (_d, categoryId) => {
      const prev = txn?.categoryId ?? null;
      invalidateAll();
      toast('Updated jar.', () => {
        void api.patch(`/api/transactions/${transactionId}`, { categoryId: prev }).then(invalidateAll);
      });
      void categoryId;
    },
    onError: (e) => toast(`Couldn’t save: ${(e as Error).message}`),
  });

  const saveEdit = useMutation({
    mutationFn: () => {
      if (!txn) throw new Error('Missing transaction');
      const body: Record<string, unknown> = {};
      if (!txn.isTransfer && payeeName.trim() !== txn.payeeName) body.payeeName = payeeName.trim();
      if (!txn.isSplit) {
        const cents = parseCents(amountStr);
        const signed = txn.amount < 0 ? -cents : cents;
        if (signed !== txn.amount) body.amount = signed;
      }
      if (date !== txn.date) body.date = date;
      if (notes.trim() !== txn.notes.trim()) body.notes = notes.trim();
      return api.patch(`/api/transactions/${txn.id}`, body);
    },
    onSuccess: () => {
      invalidateAll();
      setEditing(false);
      toast('Saved changes.');
    },
    onError: (e) => toast(`Couldn’t save: ${(e as Error).message}`),
  });

  const del = useMutation({
    mutationFn: () => api.del(`/api/transactions/${transactionId}`),
    onSuccess: () => {
      invalidateAll();
      toast(`Deleted ${txn?.payeeName || initial?.payeeName || 'purchase'}.`);
      onClose();
    },
    onError: (e) => toast(`Couldn’t delete: ${(e as Error).message}`),
  });

  const displayPayee = txn?.payeeName || initial?.payeeName || 'Unknown payee';
  const displayAmount = txn?.amount ?? initial?.amount ?? 0;
  const displayDate = txn?.date ?? initial?.date ?? '';
  const displayAccount = txn?.accountName ?? initial?.accountName ?? '';

  const cents = parseCents(amountStr);
  const editDirty =
    !!txn &&
    ((!txn.isTransfer && payeeName.trim() !== txn.payeeName) ||
      (!txn.isSplit && (txn.amount < 0 ? -cents : cents) !== txn.amount) ||
      date !== txn.date ||
      notes.trim() !== txn.notes.trim());
  const editValid = !!txn && (txn.isTransfer || !!payeeName.trim()) && (txn.isSplit || cents > 0) && /^\d{4}-\d{2}-\d{2}$/.test(date);

  return (
    <Sheet open={!!transactionId} onClose={onClose} label={`Details for ${displayPayee}`}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 8 }}>
        <div className="spread" style={{ alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0 }}>
            <span className="eyebrow">
              {displayDate ? dayLabel(displayDate) : ''}
              {displayAccount ? ` · ${displayAccount}` : ''}
              {txn && !txn.cleared ? ' · pending' : ''}
            </span>
            <h2 style={{ fontSize: 28, lineHeight: 1.1 }}>{displayPayee}</h2>
          </div>
          <span className={`amount ${displayAmount > 0 ? 'in' : ''}`} style={{ fontSize: 22, paddingTop: 14 }}>
            {money(displayAmount, { sign: true })}
          </span>
        </div>

        {detailQ.isLoading && !txn && <p className="empty">Loading details…</p>}
        {detailQ.error && <p className="error">Couldn’t load details: {(detailQ.error as Error).message}</p>}

        {txn && (
          <>
            {txn.receipt && (
              <Link
                to={`/receipts?open=${encodeURIComponent(txn.receipt.id)}`}
                onClick={onClose}
                className="card warm row"
                style={{ textDecoration: 'none', color: 'inherit', gap: 10, padding: '10px 14px' }}
              >
                <Icon name="receipt" size={18} />
                <span style={{ flex: 1, fontSize: 14 }}>
                  <strong>{txn.receipt.merchant} receipt</strong> · {txn.receipt.status === 'applied' ? 'filed' : txn.receipt.linked ? 'linked' : 'possible match'}
                </span>
                <Icon name="right" size={16} />
              </Link>
            )}

            {txn.isSplit ? (
              <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="label">Split across {txn.subtransactions.length} jars</span>
                <div className="list">
                  {txn.subtransactions.map((s) => (
                    <div key={s.id} className="list-row" style={{ minHeight: 48 }}>
                      <span className="body">
                        <span className="title">{s.categoryName ?? 'Uncategorized'}</span>
                        {s.notes && <span className="sub">{s.notes}</span>}
                      </span>
                      <span className={`amount ${s.amount > 0 ? 'in' : ''}`}>{money(s.amount, { sign: true })}</span>
                    </div>
                  ))}
                </div>
              </section>
            ) : txn.isTransfer ? (
              <p className="eyebrow" style={{ margin: 0 }}>
                Transfer between accounts. Transfers don’t come out of a jar.
              </p>
            ) : (
              <div className="field">
                <span>Jar</span>
                <JarButton
                  label="Jar"
                  value={txn.categoryId ?? ''}
                  onChange={(id) => refile.mutate(id)}
                  amount={txn.amount}
                  month={(txn.date || currentMonth()).slice(0, 7)}
                  title={txn.payeeName || 'Unknown payee'}
                  subtitle={`${dayLabel(txn.date)} · ${txn.accountName}`}
                  suggestion={initial?.suggestion}
                  payeeName={txn.payeeName}
                />
              </div>
            )}

            {txn.notes && !editing && (
              <div className="card" style={{ padding: '10px 14px' }}>
                <span className="label" style={{ display: 'block', marginBottom: 4 }}>Note</span>
                <span style={{ fontSize: 14, lineHeight: 1.4 }}>{txn.notes}</span>
              </div>
            )}

            {editing ? (
              <section className="card warm" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {!txn.isTransfer && (
                  <label className="field">
                    <span>Payee</span>
                    <input className="input" value={payeeName} onChange={(e) => setPayeeName(e.target.value)} />
                  </label>
                )}
                <div className="row" style={{ alignItems: 'stretch' }}>
                  {!txn.isSplit && (
                    <label className="field" style={{ flex: 1 }}>
                      <span>Amount</span>
                      <span className="money-input" style={{ width: '100%' }}>
                        <span style={{ color: 'var(--muted)' }}>$</span>
                        <input inputMode="decimal" value={amountStr} onChange={(e) => setAmountStr(e.target.value)} />
                      </span>
                    </label>
                  )}
                  <label className="field" style={{ flex: 1 }}>
                    <span>Date</span>
                    <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                  </label>
                </div>
                <label className="field">
                  <span>Note</span>
                  <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Add a note" />
                </label>
                <div className="row">
                  <button
                    type="button"
                    className="btn primary small"
                    style={{ flex: 1 }}
                    disabled={!editDirty || !editValid || saveEdit.isPending}
                    onClick={() => saveEdit.mutate()}
                  >
                    {saveEdit.isPending ? 'Saving…' : 'Save changes'}
                  </button>
                  <button type="button" className="btn small" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                </div>
              </section>
            ) : (
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {!txn.isSplit && !txn.isTransfer && txn.amount < 0 && (
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    onClick={() => {
                      onClose();
                      navigate(`/split/${encodeURIComponent(txn.id)}`);
                    }}
                  >
                    <Icon name="split" size={18} />
                    Split across jars
                  </button>
                )}
                <button type="button" className="btn" style={{ flex: 1 }} onClick={() => setEditing(true)}>
                  Edit details
                </button>
              </div>
            )}

            {!confirmDelete ? (
              <button type="button" className="btn" style={{ border: 'none', color: 'var(--over)' }} onClick={() => setConfirmDelete(true)}>
                Delete {txn.isTransfer ? 'transfer' : 'purchase'}…
              </button>
            ) : (
              <div className="card" style={{ borderColor: 'var(--over)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span style={{ fontSize: 14, lineHeight: 1.4 }}>
                  Remove <strong>{displayPayee}</strong> ({money(displayAmount, { sign: true })}) from Actual?
                </span>
                <div className="row">
                  <button
                    type="button"
                    className="btn small"
                    style={{ flex: 1, background: 'var(--over)', borderColor: 'var(--over)', color: 'var(--on-danger)' }}
                    disabled={del.isPending}
                    onClick={() => del.mutate()}
                  >
                    {del.isPending ? 'Deleting…' : 'Confirm delete'}
                  </button>
                  <button type="button" className="btn small" onClick={() => setConfirmDelete(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
