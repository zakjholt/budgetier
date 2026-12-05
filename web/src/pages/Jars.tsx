import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { api, type Month, type MonthCategory } from '../lib/api';
import { currentMonth, money, monthLabel, shiftMonth } from '../lib/format';

const FILLS = ['var(--fill-sage)', 'var(--fill-blue)', 'var(--fill-honey)', 'var(--fill-clay)'];

function Jar({ cat, color }: { cat: MonthCategory; color: string }) {
  const over = cat.balance < 0;
  // How full the jar is: what's left out of what was in it this month (spent is negative in Actual).
  const available = cat.balance - cat.spent;
  const pct = over ? 0 : available > 0 ? Math.min(100, Math.round((cat.balance / available) * 100)) : cat.balance > 0 ? 100 : 0;
  const leftText = over ? `${money(cat.balance, { whole: true })}` : cat.budgeted > 0 && cat.balance === 0 ? 'Empty' : money(cat.balance, { whole: true });
  return (
    <div className="jar" role="group" aria-label={`${cat.name}: ${over ? `overspent by ${money(-cat.balance)}` : `${money(cat.balance)} left`}`}>
      <div className="lid" />
      <div className={`glass ${over ? 'over' : ''}`}>
        <div className="fill" style={{ height: `${pct}%`, background: color }} />
      </div>
      <span className="name">{cat.name}</span>
      <span className={`left ${over ? 'over' : ''}`}>{leftText}</span>
    </div>
  );
}

export function JarsPage() {
  const [month, setMonth] = useState(currentMonth());
  const { data, isLoading, error } = useQuery({ queryKey: ['month', month], queryFn: () => api.get<Month>(`/api/months/${month}`) });
  const canPrev = data?.months.includes(shiftMonth(month, -1)) ?? true;
  const canNext = data?.months.includes(shiftMonth(month, 1)) ?? true;
  const toBudget = data?.toBudget ?? 0;

  return (
    <>
      <div className="spread" style={{ alignItems: 'flex-end' }}>
        <div>
          <span className="eyebrow">Our household</span>
          <h1>
            {monthLabel(month)} <em>jars</em>
          </h1>
        </div>
        <div className="row">
          <button className="icon-btn" aria-label="Previous month" disabled={!canPrev} onClick={() => setMonth(shiftMonth(month, -1))}>
            <Icon name="left" size={18} />
          </button>
          <button className="icon-btn" aria-label="Next month" disabled={!canNext} onClick={() => setMonth(shiftMonth(month, 1))}>
            <Icon name="right" size={18} />
          </button>
        </div>
      </div>

      {error && <p className="error">Couldn’t load this month: {(error as Error).message}</p>}

      {data && (
        <div className={`hero ${toBudget < 0 ? 'over' : ''}`}>
          <div className="row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
            <span className="eyebrow">{toBudget < 0 ? 'More in jars than you have' : 'Money waiting for a jar'}</span>
            <span className="big">{money(toBudget)}</span>
            <span className="eyebrow">
              {money(-data.totalSpent, { whole: true })} spent of {money(Math.abs(data.totalBudgeted), { whole: true })} budgeted
            </span>
          </div>
          <Link className="btn honey" to="/activity">
            Review
          </Link>
        </div>
      )}

      {isLoading && <p className="empty">Opening the jars…</p>}

      {data?.groups.map((g, gi) => (
        <section key={g.id} className="jar-group" aria-labelledby={`g-${g.id}`}>
          <h2 id={`g-${g.id}`} className="label">
            {g.name}
          </h2>
          <div className="jars">
            {g.categories.map((c, ci) => (
              <Jar key={c.id} cat={c} color={FILLS[(gi + ci) % FILLS.length]} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
