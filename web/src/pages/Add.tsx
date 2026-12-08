import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { JarButton } from '../components/JarButton';
import { useToast } from '../components/Toast';
import { api, type Account, type Txn } from '../lib/api';
import { dayLabel, money, todayISO } from '../lib/format';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'del'];

export function AddPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [digits, setDigits] = useState('');
  const [income, setIncome] = useState(false);
  const [payee, setPayee] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');

  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/api/accounts') });
  const recent = useQuery({ queryKey: ['transactions', 45], queryFn: () => api.get<Txn[]>('/api/transactions?days=45') });
  const onBudget = (accounts.data ?? []).filter((a) => !a.offbudget);
  useEffect(() => {
    if (!accountId && onBudget[0]) setAccountId(onBudget[0].id);
  }, [accountId, onBudget]);

  // Pick the jar this payee usually goes in.
  useEffect(() => {
    const p = payee.trim().toLowerCase();
    if (!p || categoryId) return;
    const last = recent.data?.find((t) => t.payeeName.toLowerCase() === p && t.categoryId && !t.isSplit);
    if (last?.categoryId) setCategoryId(last.categoryId);
  }, [payee]); // eslint-disable-line react-hooks/exhaustive-deps

  const cents = Number(digits || '0');
  const usual = recent.data?.find((t) => t.payeeName.toLowerCase() === payee.trim().toLowerCase() && t.suggestion)?.suggestion ?? null;
  const payees = [...new Set((recent.data ?? []).map((t) => t.payeeName).filter(Boolean))].slice(0, 40);

  const save = useMutation({
    mutationFn: () =>
      api.post('/api/transactions', {
        accountId,
        date,
        amount: income ? cents : -cents,
        payeeName: payee,
        categoryId: categoryId || null,
        notes: notes.trim() || undefined,
      }),
    onSuccess: () => {
      void qc.invalidateQueries();
      toast(`Saved ${payee.trim()} (${money(income ? cents : -cents, { sign: true })}).`);
      navigate('/activity');
    },
  });

  const press = (k: string) =>
    setDigits((d) => (k === 'del' ? d.slice(0, -1) : (d + k).replace(/^0+/, '').slice(0, 9)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        press(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        press('del');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const switchType = (nextIncome: boolean) => {
    if (nextIncome !== income) {
      setIncome(nextIncome);
      setCategoryId('');
    }
  };

  return (
    <>
      <h1>{income ? 'Money in' : 'New purchase'}</h1>
      <div className="segmented" role="group" aria-label="Type">
        <button type="button" aria-pressed={!income} onClick={() => switchType(false)}>
          Spent
        </button>
        <button type="button" aria-pressed={income} onClick={() => switchType(true)}>
          Received
        </button>
      </div>

      <div className="amount-display" aria-live="polite" style={{ color: income ? 'var(--green)' : 'var(--ink)' }}>
        {income ? '+' : ''}
        {money(cents)}
      </div>

      <div className="keypad">
        {KEYS.map((k) => (
          <button key={k} onClick={() => press(k)} aria-label={k === 'del' ? 'Delete digit' : k}>
            {k === 'del' ? '⌫' : k}
          </button>
        ))}
      </div>

      <label className="field">
        <span>Payee</span>
        <input className="input" list="payees" value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="Where was it?" />
        <datalist id="payees">
          {payees.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </label>
      <div className="field">
        <span>Jar</span>
        <JarButton
          label="Jar"
          value={categoryId}
          onChange={setCategoryId}
          amount={income ? cents : -cents}
          month={date.slice(0, 7)}
          title={payee.trim() || (income ? 'Money in' : 'New purchase')}
          subtitle={dayLabel(date)}
          suggestion={usual}
          payeeName={payee.trim()}
        />
      </div>
      <div className="row" style={{ alignItems: 'stretch' }}>
        <label className="field" style={{ flex: 1 }}>
          <span>Account</span>
          <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {onBudget.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ flex: 1 }}>
          <span>Date</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>Note (optional)</span>
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was it for?" />
      </label>

      {save.error && <p className="error">Couldn’t save: {(save.error as Error).message}</p>}
      <button className="btn primary" disabled={!cents || !payee.trim() || !accountId || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? 'Saving…' : 'Save'}
      </button>
    </>
  );
}
