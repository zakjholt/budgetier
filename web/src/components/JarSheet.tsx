import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type MonthCategory } from '../lib/api';
import { parseCents, useBudgetChange } from '../lib/budget';
import { dayLabel, money, monthLabel, shiftMonth } from '../lib/format';
import { useJars, useMonth, type JarInfo } from '../lib/jars';
import { useManage, type AdminJar } from '../lib/manage';
import { JarPicker } from './JarPicker';
import { MiniJar } from './MiniJar';
import { Sheet } from './Sheet';
import { TransactionSheet } from './TransactionSheet';

type JarTxn = { id: string; parentId?: string | null; date: string; amount: number; payeeName: string; accountName: string; partOfSplit: boolean };

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

/** Preset amounts plus an "other" field. `value` is cents. */
function AmountChoice({ presets, value, onChange }: { presets: { label: string; cents: number }[]; value: number; onChange: (c: number) => void }) {
  const [other, setOther] = useState('');
  const isPreset = presets.some((p) => p.cents === value);
  return (
    <div className="row" style={{ flexWrap: 'wrap' }}>
      {presets.map((p) => (
        <Chip key={p.label} on={value === p.cents && !other} onClick={() => { setOther(''); onChange(value === p.cents ? 0 : p.cents); }}>
          {p.label}
        </Chip>
      ))}
      <label className="money-input" style={{ width: 120, minHeight: 40 }}>
        <span style={{ color: 'var(--muted)' }}>$</span>
        <span className="sr-only">Other amount</span>
        <input
          inputMode="decimal"
          placeholder="Other"
          value={other || (!isPreset && value ? (value / 100).toFixed(2) : '')}
          onChange={(e) => { setOther(e.target.value); onChange(parseCents(e.target.value)); }}
        />
      </label>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="tile">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function JarView({
  month,
  cat,
  jar,
  adminJar,
  toBudget,
  onMove,
  onInspectTxn,
}: {
  month: string;
  cat: MonthCategory;
  jar: JarInfo;
  adminJar?: AdminJar;
  toBudget: number;
  onMove: () => void;
  onInspectTxn: (t: JarTxn) => void;
}) {
  const [mode, setMode] = useState<'add' | 'take'>('add');
  const [amount, setAmount] = useState(cat.balance < 0 ? -cat.balance : 0);
  const change = useBudgetChange(month);
  const txns = useQuery({
    queryKey: ['jar-txns', month, cat.id],
    queryFn: () => api.get<JarTxn[]>(`/api/months/${month}/categories/${cat.id}/transactions`),
  });
  useEffect(() => setAmount(mode === 'add' && cat.balance < 0 ? -cat.balance : 0), [mode, cat.balance]);

  const delta = mode === 'add' ? amount : -amount;
  const left = cat.balance + delta;
  const waitingAfter = toBudget - delta;
  const tooMuch = mode === 'add' && amount > toBudget;
  const targetNeed = adminJar?.targetThisMonth != null ? Math.max(0, adminJar.targetThisMonth - cat.budgeted) : 0;
  const usualNeed = cat.usual != null && cat.usual > cat.budgeted ? cat.usual - cat.budgeted : 0;
  const presets =
    mode === 'add'
      ? [
          ...(cat.balance < 0 ? [{ label: `Cover the ${money(-cat.balance)}`, cents: -cat.balance }] : []),
          ...(targetNeed > 0 && targetNeed !== -cat.balance
            ? [{ label: `Up to target (+${money(targetNeed, { whole: true })})`, cents: targetNeed }]
            : []),
          ...(usualNeed > 0 && usualNeed !== targetNeed && usualNeed !== -cat.balance
            ? [{ label: `Up to usual (+${money(usualNeed, { whole: true })})`, cents: usualNeed }]
            : []),
          { label: '+$25', cents: 2500 },
          { label: '+$50', cents: 5000 },
        ]
      : [
          ...(cat.balance > 0 ? [{ label: `All ${money(cat.balance)}`, cents: cat.balance }] : []),
          { label: '$25', cents: 2500 },
          { label: '$50', cents: 5000 },
        ];

  return (
    <>
      <div className="spread" style={{ alignItems: 'center' }}>
        <div className="row" style={{ gap: 16, minWidth: 0 }}>
          <div className="jar" aria-hidden="true">
            <div className={`lid ${cat.balance < 0 ? 'over' : ''}`} />
            <div className={`glass ${cat.balance < 0 ? 'over' : ''}`} style={{ width: 70, height: 70 }}>
              <div className="fill" style={{ height: `${jar.fillPct}%`, background: jar.color }} />
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <span className="eyebrow">
              {jar.group} · {monthLabel(month)}
            </span>
            <h2 style={{ fontSize: 30, lineHeight: 1.05 }}>{cat.name}</h2>
            <strong style={{ fontSize: 16, color: cat.balance < 0 ? 'var(--over)' : undefined }}>
              {cat.balance < 0 ? `${money(-cat.balance)} over` : cat.balance === 0 ? 'Empty' : `${money(cat.balance)} left`}
            </strong>
          </div>
        </div>
        <Link className="btn small" to={`/manage/jar/${cat.id}`}>
          Edit
        </Link>
      </div>

      <div className="tiles">
        <Tile label="Put in this month" value={money(cat.budgeted)} />
        <Tile label="Spent this month" value={money(-cat.spent)} />
        <Tile label={`Carried from ${monthLabel(shiftMonth(month, -1))}`} value={money(cat.carried)} />
        <Tile label="Usually put in" value={cat.usual == null ? '—' : money(cat.usual)} />
      </div>

      {adminJar && adminJar.target.kind !== 'none' && (
        <div className="tile" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span>Target</span>
          <strong style={{ fontSize: 14, textAlign: 'right' }}>
            {adminJar.targetText}
            {targetNeed > 0 ? ` · ${money(targetNeed, { whole: true })} left to fund` : ' · funded'}
          </strong>
        </div>
      )}

      <section className="card warm" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="segmented" role="group" aria-label="Add or take out">
          <button aria-pressed={mode === 'add'} onClick={() => setMode('add')}>Add money</button>
          <button aria-pressed={mode === 'take'} onClick={() => setMode('take')}>Take money out</button>
        </div>
        <AmountChoice key={mode} presets={presets} value={amount} onChange={setAmount} />
        {amount > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
            <div className="spread"><span className="eyebrow">In this jar</span><span>{money(cat.balance)} → <strong style={{ color: left < 0 ? 'var(--over)' : undefined }}>{money(left)}</strong></span></div>
            <div className="spread"><span className="eyebrow">Money waiting for a jar</span><span>{money(toBudget)} → <strong style={{ color: waitingAfter < 0 ? 'var(--over)' : undefined }}>{money(waitingAfter)}</strong></span></div>
          </div>
        )}
        {tooMuch && <span className="error">Only {money(toBudget)} is waiting. Move money from another jar instead.</span>}
        <button
          className="btn primary"
          disabled={!amount || tooMuch || change.isPending}
          onClick={() =>
            change.mutate({
              changes: [{ categoryId: cat.id, add: delta }],
              message: mode === 'add' ? `Put ${money(amount)} in ${cat.name}.` : `Took ${money(amount)} out of ${cat.name}.`,
            })
          }
        >
          {!amount ? 'Choose an amount' : mode === 'add' ? `Put ${money(amount)} in ${cat.name}` : `Take ${money(amount)} out`}
        </button>
        <button className="btn" onClick={onMove}>Move money from another jar</button>
      </section>

      <section>
        <h3 className="label" style={{ margin: '4px 0' }}>In this jar this month</h3>
        {txns.isLoading && <p className="empty">Loading…</p>}
        {txns.data?.length === 0 && <p className="empty">Nothing spent from this jar yet.</p>}
        <div className="list">
          {txns.data?.slice(0, 6).map((t) => (
            <button
              type="button"
              key={t.id}
              className="list-row clickable"
              style={{ minHeight: 48 }}
              onClick={() => onInspectTxn(t)}
            >
              <span className="body">
                <span className="title">{t.payeeName || 'Unknown payee'}</span>
                <span className="sub">{dayLabel(t.date)}{t.partOfSplit ? ' · part of a split' : ''}</span>
              </span>
              <span className={`amount ${t.amount > 0 ? 'in' : ''}`}>{money(t.amount, { sign: true })}</span>
            </button>
          ))}
        </div>
        {(txns.data?.length ?? 0) > 0 && (
          <Link to={`/activity?q=${encodeURIComponent(cat.name)}`} style={{ display: 'inline-flex', minHeight: 40, alignItems: 'center', fontWeight: 600 }}>
            See all in Activity
          </Link>
        )}
      </section>
    </>
  );
}

const WAITING = 'waiting';

function MoveView({ month, to, jars, toBudget, onDone }: { month: string; to: MonthCategory; jars: JarInfo[]; toBudget: number; onDone: () => void }) {
  const need = to.balance < 0 ? -to.balance : 0;
  const options = useMemo(
    () => jars.filter((j) => j.id !== to.id && (j.balance ?? 0) > 0).sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0)),
    [jars, to.id],
  );
  // Prefer another jar with money since the person chose "Move money from another jar".
  const [fromId, setFromId] = useState(options[0]?.id ?? (toBudget > 0 ? WAITING : ''));
  const [amount, setAmount] = useState(need || 2500);
  const [picking, setPicking] = useState(false);
  const change = useBudgetChange(month);
  const fromJar = jars.find((j) => j.id === fromId);
  const from = fromId === WAITING ? { id: WAITING, name: 'Money waiting for a jar', balance: toBudget } : fromJar ? { id: fromJar.id, name: fromJar.name, balance: fromJar.balance ?? 0 } : undefined;
  const shown = [...options.slice(0, 3), ...(fromJar && !options.slice(0, 3).some((o) => o.id === fromJar.id) ? [fromJar] : [])];
  const tooMuch = fromId === WAITING && amount > toBudget;

  return (
    <>
      <h2 style={{ fontSize: 28 }}>
        Move money into <em>{to.name}</em>
      </h2>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 className="label" style={{ margin: 0 }}>Take it from</h3>
        {toBudget > 0 && (
          <button className={`jar-row card-row ${fromId === WAITING ? 'selected' : ''}`} aria-pressed={fromId === WAITING} onClick={() => setFromId(WAITING)}>
            <span className="waiting-dot" aria-hidden="true">$</span>
            <span className="jar-row-name">Money waiting for a jar</span>
            <span className="jar-row-figures"><span className="left">{money(toBudget)}</span></span>
          </button>
        )}
        {shown.map((j) => (
          <button key={j.id} className={`jar-row card-row ${j.id === fromId ? 'selected' : ''}`} aria-pressed={j.id === fromId} onClick={() => setFromId(j.id)}>
            <MiniJar fillPct={j.fillPct} color={j.color} />
            <span className="jar-row-name">{j.name}</span>
            <span className="jar-row-figures"><span className="left">{money(j.balance ?? 0)}</span></span>
          </button>
        ))}
        {options.length === 0 && toBudget <= 0 && <p className="empty">No money is waiting and no other jar has money in it this month.</p>}
        <button className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setPicking(true)}>Another jar…</button>
      </section>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 className="label" style={{ margin: 0 }}>How much</h3>
        <AmountChoice
          presets={[...(need ? [{ label: `Exactly ${money(need)}`, cents: need }] : []), { label: '$25', cents: 2500 }, { label: '$50', cents: 5000 }, { label: '$100', cents: 10000 }]}
          value={amount}
          onChange={setAmount}
        />
      </section>
      {from && amount > 0 && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div className="spread">
            <strong>{from.name}</strong>
            <span style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
              <span className="eyebrow">{money(from.balance)} →</span>{' '}
              <strong style={{ color: from.balance - amount < 0 ? 'var(--over)' : undefined }}>{money(from.balance - amount)}</strong>
            </span>
          </div>
          <div className="spread">
            <strong>{to.name}</strong>
            <span style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
              <span className="eyebrow">{money(to.balance)} →</span>{' '}
              <strong style={{ color: to.balance + amount < 0 ? 'var(--over)' : undefined }}>{money(to.balance + amount)}</strong>
            </span>
          </div>
        </div>
      )}
      {tooMuch && <span className="error">Only {money(toBudget)} is waiting.</span>}
      <button
        className="btn primary"
        disabled={!from || !amount || tooMuch || change.isPending}
        onClick={() =>
          change.mutate(
            {
              changes: from!.id === WAITING ? [{ categoryId: to.id, add: amount }] : [{ categoryId: from!.id, add: -amount }, { categoryId: to.id, add: amount }],
              message: from!.id === WAITING ? `Put ${money(amount)} in ${to.name}.` : `Moved ${money(amount)} from ${from!.name} to ${to.name}.`,
            },
            { onSuccess: onDone },
          )
        }
      >
        {!from || !amount ? 'Choose where from and how much' : from.id === WAITING ? `Put ${money(amount)} in ${to.name}` : `Move ${money(amount)} from ${from.name}`}
      </button>
      <JarPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(j) => { setFromId(j.id); setPicking(false); }}
        title={`Take ${money(amount)} from…`}
        subtitle={`Moving into ${to.name}`}
        amount={-amount}
        month={month}
        selectedId={fromId}
        excludeIds={[to.id]}
      />
    </>
  );
}

/** Opens a jar: its numbers, adding or taking out money, moving money in, and what was spent. */
export function JarSheet({ month, jarId, onClose }: { month: string; jarId: string | null; onClose: () => void }) {
  const [view, setView] = useState<'jar' | 'move'>('jar');
  const [inspecting, setInspecting] = useState<JarTxn | null>(null);
  const monthQ = useMonth(month);
  const manageQ = useManage(month, !!jarId);
  const { jars } = useJars(month);
  useEffect(() => {
    setView('jar');
    setInspecting(null);
  }, [jarId]);
  const cat = monthQ.data?.groups.flatMap((g) => g.categories).find((c) => c.id === jarId);
  const jar = jars.find((j) => j.id === jarId);
  const adminJar = manageQ.data?.flatMap((g) => g.jars).find((j) => j.id === jarId);

  return (
    <>
      <Sheet open={!!jarId && !!cat && !!jar} onClose={onClose} label={cat ? `${cat.name} jar` : 'Jar'} onBack={view === 'move' ? () => setView('jar') : undefined}>
        {cat && jar && monthQ.data && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 8 }}>
            {view === 'jar' ? (
              <JarView
                key={cat.id}
                month={month}
                cat={cat}
                jar={jar}
                adminJar={adminJar}
                toBudget={monthQ.data.toBudget}
                onMove={() => setView('move')}
                onInspectTxn={(t) => setInspecting(t)}
              />
            ) : (
              <MoveView month={month} to={cat} jars={jars} toBudget={monthQ.data.toBudget} onDone={() => setView('jar')} />
            )}
          </div>
        )}
      </Sheet>
      <TransactionSheet
        transactionId={inspecting ? (inspecting.parentId ?? inspecting.id) : null}
        initial={inspecting}
        onClose={() => setInspecting(null)}
      />
    </>
  );
}
