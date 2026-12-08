import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { MiniJar } from '../components/MiniJar';
import { isLow } from './Jars';
import type { MonthCategory } from '../lib/api';
import { parseCents, useBudgetChange } from '../lib/budget';
import { currentMonth, money, monthLabel } from '../lib/format';
import { useJars, useMonth } from '../lib/jars';
import { useManage } from '../lib/manage';

const STEP = 500;

/** Amount to bring a jar back to even. */
const coverNeed = (c: MonthCategory) => (c.balance < 0 ? -c.balance : 0);
/** Amount to bring a jar's monthly amount up to its usual. */
const usualNeed = (c: MonthCategory) => (c.usual != null && c.usual > c.budgeted ? c.usual - c.budgeted : 0);

function Row({
  cat,
  add,
  setAdd,
  color,
  fillPct,
  targetNeedAmt,
}: {
  cat: MonthCategory;
  add: number;
  setAdd: (v: number) => void;
  color: string;
  fillPct: number;
  targetNeedAmt: number;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const after = cat.balance + add;
  const hint =
    targetNeedAmt > 0
      ? ` · needs ${money(targetNeedAmt, { whole: true })} for target`
      : usualNeed(cat) > 0
        ? ` · usually ${money(cat.usual!, { whole: true })} goes in`
        : '';
  const sub =
    cat.balance < 0
      ? after < 0
        ? `${money(-after)} over`
        : `Covered${after > 0 ? ` · ${money(after)} left` : ''}`
      : `${money(after, { whole: true })} left${hint}`;
  return (
    <div className="list-row" style={{ minHeight: 64 }}>
      <MiniJar fillPct={after <= 0 ? 0 : add ? Math.max(fillPct, 10) : fillPct} color={color} over={after < 0} size={24} />
      <span className="body">
        <span className="title">{cat.name}</span>
        <span className="sub" style={{ color: after < 0 ? 'var(--over)' : undefined }}>{sub}</span>
      </span>
      <span className="stepper">
        <button aria-label={`Five dollars less for ${cat.name}`} disabled={add <= 0} onClick={() => setAdd(Math.max(0, add - STEP))}>−</button>
        <label>
          <span className="sr-only">Amount to add to {cat.name}</span>
          <input
            inputMode="decimal"
            value={editing ?? (add ? `+${money(add, { whole: true })}` : '$0')}
            onFocus={() => setEditing(add ? (add / 100).toFixed(2) : '')}
            onChange={(e) => setEditing(e.target.value)}
            onBlur={() => {
              setAdd(parseCents(editing ?? ''));
              setEditing(null);
            }}
            style={{ color: add ? 'var(--green)' : 'var(--muted)' }}
          />
        </label>
        <button aria-label={`Five dollars more for ${cat.name}`} onClick={() => setAdd(add + STEP)}>+</button>
      </span>
    </div>
  );
}

export function FillPage() {
  const [params] = useSearchParams();
  const month = params.get('month') ?? currentMonth();
  const navigate = useNavigate();
  const { data } = useMonth(month);
  const { jars } = useJars(month);
  const change = useBudgetChange(month);
  const [adds, setAdds] = useState<Record<string, number>>({});
  const [showAll, setShowAll] = useState(false);
  const appliedPreset = useRef(false);

  const all = useMemo(() => data?.groups.flatMap((g) => g.categories) ?? [], [data]);
  useEffect(() => {
    if (appliedPreset.current || !data || params.get('preset') !== 'cover') return;
    appliedPreset.current = true;
    const next: Record<string, number> = {};
    for (const c of all) {
      const need = coverNeed(c);
      if (need > 0) next[c.id] = need;
    }
    setAdds(next);
  }, [data, all, params]);
  // What each jar's target asks for this month, beyond what's already in it.
  const manage = useManage(month);
  const targetNeedById = new Map(
    (manage.data ?? []).flatMap((g) => g.jars).map((j) => [j.id, j.targetThisMonth != null ? Math.max(0, j.targetThisMonth - j.budgeted) : 0]),
  );
  const targetNeed = (c: MonthCategory) => targetNeedById.get(c.id) ?? 0;
  const attention = all.filter((c) => c.balance < 0 || isLow(c));
  const below = all.filter((c) => !attention.includes(c) && (usualNeed(c) > 0 || (targetNeedById.get(c.id) ?? 0) > 0));
  const rest = all.filter((c) => !attention.includes(c) && !below.includes(c));
  const targetTotal = all.reduce((a, c) => a + targetNeed(c), 0);
  const coverTotal = all.reduce((a, c) => a + coverNeed(c), 0);
  const usualTotal = all.reduce((a, c) => a + usualNeed(c), 0);

  const total = Object.values(adds).reduce((a, b) => a + b, 0);
  const waiting = (data?.toBudget ?? 0) - total;
  const count = Object.values(adds).filter(Boolean).length;
  const setAdd = (id: string) => (v: number) => setAdds((a) => ({ ...a, [id]: v }));
  const raiseTo = (need: (c: MonthCategory) => number) =>
    setAdds((a) => Object.fromEntries(all.map((c) => [c.id, Math.max(a[c.id] ?? 0, need(c))])));

  const backTo = month === currentMonth() ? '/' : `/?month=${month}`;
  const hasTargetBelow = below.some((c) => targetNeed(c) > 0);
  const row = (c: MonthCategory) => {
    const j = jars.find((x) => x.id === c.id);
    return (
      <Row
        key={c.id}
        cat={c}
        add={adds[c.id] ?? 0}
        setAdd={setAdd(c.id)}
        color={j?.color ?? 'var(--fill-sage)'}
        fillPct={j?.fillPct ?? 0}
        targetNeedAmt={targetNeed(c)}
      />
    );
  };

  if (!data) return <p className="empty">Loading…</p>;

  return (
    <>
      <div className="row">
        <Link className="icon-btn" aria-label="Back to jars" to={backTo}>
          <Icon name="left" size={18} />
        </Link>
        <div>
          <span className="eyebrow">{monthLabel(month, { withYear: month.slice(0, 4) !== currentMonth().slice(0, 4) })}</span>
          <h1 style={{ fontSize: 30 }}>Fill jars</h1>
        </div>
      </div>

      <div className="hero sticky-hero" style={{ padding: '12px 16px' }}>
        <span className="eyebrow">Still waiting for a jar</span>
        <span role="status" className="big" style={{ fontSize: 28, color: waiting < 0 ? 'var(--hero-over-text)' : undefined }}>
          {money(waiting)}
        </span>
      </div>

      <div className="quick-fills">
        {coverTotal > 0 && (
          <button type="button" className="btn small" onClick={() => raiseTo(coverNeed)}>
            Cover overspending · {money(coverTotal)}
          </button>
        )}
        {targetTotal > 0 && (
          <button type="button" className="btn small" onClick={() => raiseTo(targetNeed)}>
            Fund targets · {money(targetTotal)}
          </button>
        )}
        {usualTotal > 0 && (
          <button type="button" className="btn small" onClick={() => raiseTo(usualNeed)}>
            Top up to usual · {money(usualTotal, { whole: true })}
          </button>
        )}
        {total > 0 && (
          <button type="button" className="btn small" style={{ borderStyle: 'dashed' }} onClick={() => setAdds({})}>
            Clear
          </button>
        )}
      </div>

      {attention.length > 0 && (
        <section>
          <h2 className="label">Needs attention</h2>
          <div className="list">{attention.map(row)}</div>
        </section>
      )}
      {below.length > 0 && (
        <section>
          <h2 className="label">{hasTargetBelow ? 'Below target or usual' : 'Below the usual amount'}</h2>
          <div className="list">{below.map(row)}</div>
        </section>
      )}
      {rest.length > 0 &&
        (showAll ? (
          <section>
            <h2 className="label">Everything else</h2>
            <div className="list">{rest.map(row)}</div>
          </section>
        ) : (
          <button className="btn" onClick={() => setShowAll(true)}>
            Show the other {rest.length} jar{rest.length > 1 ? 's' : ''}
          </button>
        ))}

      {change.error && <p className="error">Couldn’t save: {(change.error as Error).message}</p>}
      <button
        className="btn primary"
        disabled={!total || waiting < 0 || change.isPending}
        onClick={() =>
          change.mutate(
            {
              changes: Object.entries(adds).filter(([, v]) => v > 0).map(([categoryId, add]) => ({ categoryId, add })),
              message: `Put ${money(total)} in ${count} jar${count > 1 ? 's' : ''}.`,
            },
            { onSuccess: () => navigate(backTo) },
          )
        }
      >
        {waiting < 0 ? `${money(-waiting)} more than you have` : total ? `Put ${money(total)} in ${count} jar${count > 1 ? 's' : ''}` : 'Choose amounts above'}
      </button>
    </>
  );
}
