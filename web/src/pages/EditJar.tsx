import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { JarPicker } from '../components/JarPicker';
import { api } from '../lib/api';
import { parseCents } from '../lib/budget';
import { currentMonth, money, monthLabel, shiftMonth } from '../lib/format';
import { useAdminChange, useManage, type Target } from '../lib/manage';

type Kind = 'none' | 'monthly' | 'upto' | 'by';
type Spending = { months: string[]; jars: { id: string; perMonth: number[]; average: number }[] };

const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'none', label: 'No target' },
  { kind: 'monthly', label: 'Same each month' },
  { kind: 'upto', label: 'Refill up to' },
  { kind: 'by', label: 'Save by a date' },
];

/** The line Actual will store, mirroring the server. */
function templateLine(t: Target | null) {
  if (!t) return '(no template)';
  const d = (c: number) => (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2));
  if (t.kind === 'upto') return `#template up to ${d(t.amount)}`;
  if (t.kind === 'by') return `#template ${d(t.amount)} by ${t.month}`;
  return `#template ${d(t.amount)}`;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function monthsUntil(month: string) {
  const [y, m] = month.split('-').map(Number);
  const [cy, cm] = currentMonth().split('-').map(Number);
  return Math.max(1, (y - cy) * 12 + (m - cm) + 1);
}

export function EditJarPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data: groups } = useManage();
  const change = useAdminChange();
  const jar = groups?.flatMap((g) => g.jars).find((j) => j.id === id);
  const history = useQuery({ queryKey: ['spending', id], queryFn: () => api.get<Spending>(`/api/spending?months=3&endMonth=${shiftMonth(currentMonth(), -1)}&categoryId=${id}`), enabled: !!id });

  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState('');
  const [kind, setKind] = useState<Kind>('none');
  const [amount, setAmount] = useState('');
  const [byMonth, setByMonth] = useState(shiftMonth(currentMonth(), 6));
  const [deleting, setDeleting] = useState(false);
  const [picking, setPicking] = useState(false);
  const usage = useQuery({ queryKey: ['usage', id], queryFn: () => api.get<{ purchases: number; balance: number }>(`/api/jars/${id}/usage`), enabled: deleting });

  useEffect(() => {
    if (!jar) return;
    setName(jar.name);
    setGroupId(jar.groupId);
    const t = jar.target;
    if (t.kind === 'monthly' || t.kind === 'upto' || t.kind === 'by') {
      setKind(t.kind);
      setAmount((t.amount / 100).toFixed(t.amount % 100 ? 2 : 0));
      if (t.kind === 'by') setByMonth(t.month);
    } else setKind('none');
  }, [jar?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const cents = parseCents(amount);
  const target: Target | null = kind === 'none' || !cents ? null : kind === 'by' ? { kind, amount: cents, month: byMonth } : { kind, amount: cents };
  const spend = history.data?.jars.find((j) => j.id === id);
  const perMonth = spend?.perMonth ?? history.data?.months.map(() => 0) ?? [];
  const average = spend?.average ?? 0;
  const maxBar = Math.max(1, ...perMonth);

  const explain = useMemo(() => {
    if (kind === 'none') return 'Nothing planned for this jar. Fill jars won’t suggest topping it up.';
    if (!cents) return 'Enter an amount.';
    if (kind === 'monthly') return `Put ${money(cents)} in every month.${average ? (cents < average ? ' That’s less than you usually spend from it.' : ' That covers what you usually spend from it.') : ''}`;
    if (kind === 'upto') return `Each month, top the jar back up to ${money(cents)}, so leftovers count toward it.`;
    return `Save ${money(cents)} by ${monthLabel(byMonth)} ${byMonth.slice(0, 4)}: about ${money(Math.ceil(cents / monthsUntil(byMonth)))} a month from now, less whatever the jar already holds.`;
  }, [kind, cents, average, byMonth]);

  if (!groups) return <p className="empty">Loading…</p>;
  if (!jar) {
    return (
      <>
        <p className="empty">That jar doesn’t exist any more.</p>
        <Link className="btn" to="/manage">Back to Manage jars</Link>
      </>
    );
  }

  const targetChanged = jar.targetEditable && templateLine(target) !== templateLine(jar.target.kind === 'none' || jar.target.kind === 'custom' ? null : (jar.target as Target));
  const dirty = name.trim() !== jar.name || groupId !== jar.groupId || targetChanged;
  const save = () => {
    const body: Record<string, unknown> = {};
    if (name.trim() !== jar.name) body.name = name.trim();
    if (groupId !== jar.groupId) body.groupId = groupId;
    if (targetChanged) body.target = target;
    change.mutate({ run: () => api.patch(`/api/jars/${id}`, body), message: `Saved ${name.trim()}.` }, { onSuccess: () => navigate('/manage') });
  };

  return (
    <>
      <div className="row">
        <Link className="icon-btn" aria-label="Back to Manage jars" to="/manage">
          <Icon name="left" size={18} />
        </Link>
        <h1 style={{ fontSize: 28 }}>Edit jar</h1>
      </div>

      <label className="field">
        <span>Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>

      <div className="field">
        <span>Group</span>
        <div className="row" style={{ flexWrap: 'wrap' }} role="group" aria-label="Group">
          {groups.map((g) => (
            <button key={g.id} type="button" className={`chip ${g.id === groupId ? 'on' : ''}`} aria-pressed={g.id === groupId} onClick={() => setGroupId(g.id)}>
              {g.name}
            </button>
          ))}
        </div>
      </div>

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <h2>Target</h2>
        {jar.targetEditable ? (
          <>
            <div className="target-kinds" role="group" aria-label="Kind of target">
              {KINDS.map((k) => (
                <button key={k.kind} type="button" className={`chip ${kind === k.kind ? 'on' : ''}`} aria-pressed={kind === k.kind} onClick={() => setKind(k.kind)}>
                  {k.label}
                </button>
              ))}
            </div>
            {kind !== 'none' && (
              <div className="row">
                <label className="money-input" style={{ flex: 1, width: 'auto' }}>
                  <span style={{ color: 'var(--muted)' }}>$</span>
                  <span className="sr-only">Target amount</span>
                  <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
                </label>
                {kind === 'by' && (() => {
                  const [yStr, mStr] = byMonth.split('-');
                  const baseYear = Number(currentMonth().slice(0, 4));
                  const selYear = Number(yStr) || baseYear;
                  const minYear = Math.min(baseYear, selYear);
                  const years = Array.from({ length: 11 }, (_, i) => minYear + i);
                  return (
                    <div className="row" style={{ flex: 1.4, gap: 6 }}>
                      <label className="field" style={{ flex: 1.2 }}>
                        <span className="sr-only">Target month</span>
                        <select
                          className="select"
                          value={mStr}
                          onChange={(e) => setByMonth(`${yStr}-${e.target.value}`)}
                        >
                          {MONTH_NAMES.map((label, idx) => {
                            const val = String(idx + 1).padStart(2, '0');
                            return (
                              <option key={val} value={val}>
                                {label.slice(0, 3)}
                              </option>
                            );
                          })}
                        </select>
                      </label>
                      <label className="field" style={{ flex: 1 }}>
                        <span className="sr-only">Target year</span>
                        <select
                          className="select"
                          value={yStr}
                          onChange={(e) => setByMonth(`${e.target.value}-${mStr}`)}
                        >
                          {years.map((yr) => (
                            <option key={yr} value={String(yr)}>
                              {yr}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  );
                })()}
              </div>
            )}
            <span className="eyebrow" style={{ lineHeight: 1.4 }}>{explain}</span>
          </>
        ) : (
          <p className="eyebrow" style={{ margin: 0, lineHeight: 1.45 }}>
            {jar.targetText}. This jar’s target is set up in Actual in a way Budgetier doesn’t edit, so change it in Actual.
          </p>
        )}

        <div style={{ borderTop: 'var(--bw-line) solid var(--line)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="label">Spent from this jar, last 3 full months</span>
          <div className="bars" aria-label="Spending in the last three months">
            {history.data?.months.map((m, i) => (
              <div key={m} className="bar">
                <strong>{money(perMonth[i] ?? 0, { whole: true })}</strong>
                <span style={{ height: `${Math.round(((perMonth[i] ?? 0) / maxBar) * 56)}px` }} />
                <span className="eyebrow">{monthLabel(m).slice(0, 3)}</span>
              </div>
            ))}
          </div>
          <span className="eyebrow">
            Average <strong style={{ color: 'var(--ink)' }}>{money(average, { whole: true })}</strong> a month.
          </span>
        </div>
        {jar.targetEditable && <code className="template-line">Saved in Actual as: {templateLine(target)}</code>}
      </section>

      {change.error && <p className="error">Couldn’t save.</p>}
      <button type="button" className="btn primary" disabled={!dirty || !name.trim() || (kind !== 'none' && !cents) || change.isPending} onClick={save}>
        {change.isPending ? 'Saving…' : 'Save'}
      </button>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 8, borderTop: 'var(--bw-line) solid var(--line)' }}>
        <button
          type="button"
          className="btn"
          onClick={() =>
            change.mutate(
              { run: () => api.patch(`/api/jars/${id}`, { hidden: !jar.hidden }), message: jar.hidden ? `${jar.name} is showing again.` : `${jar.name} is hidden.` },
              { onSuccess: () => navigate('/manage') },
            )
          }
        >
          {jar.hidden ? 'Show this jar' : 'Hide this jar'}
        </button>

        {!deleting ? (
          <button type="button" className="btn" style={{ border: 'none', color: 'var(--over)' }} onClick={() => setDeleting(true)}>
            Delete jar…
          </button>
        ) : (
          <div className="card" style={{ borderColor: 'var(--over)', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ lineHeight: 1.4 }}>
              {usage.data
                ? `${jar.name} has ${usage.data.purchases} purchase${usage.data.purchases === 1 ? '' : 's'} and ${money(usage.data.balance)} in it. They’ll move to the jar you choose.`
                : 'Checking what’s in this jar…'}
            </span>
            <button type="button" className="btn" style={{ background: 'var(--over)', borderColor: 'var(--over)', color: 'var(--on-danger)' }} onClick={() => setPicking(true)}>
              Choose a jar, then delete {jar.name}
            </button>
          </div>
        )}
      </div>

      <JarPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(j) => {
          setPicking(false);
          if (j.id === id) return;
          change.mutate({ run: () => api.del(`/api/jars/${id}`, { moveTo: j.id }), message: `Deleted ${jar.name}; everything moved to ${j.name}.` }, { onSuccess: () => navigate('/manage') });
        }}
        title={`Move ${jar.name} into…`}
        subtitle="Its purchases and money go here"
        amount={0}
        month={currentMonth()}
        excludeIds={[id]}
      />
    </>
  );
}
