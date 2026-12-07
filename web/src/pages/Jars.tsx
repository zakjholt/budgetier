import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { JarSheet } from '../components/JarSheet';
import type { MonthCategory } from '../lib/api';
import { currentMonth, money, monthLabel, shiftMonth } from '../lib/format';
import { FILLS, fillPercent, useMonth } from '../lib/jars';
import { useOpenSuggestions } from '../lib/manage';

/** A jar is running low when less than 15% of what was in it this month is left. */
export const isLow = (c: MonthCategory) => c.balance > 0 && fillPercent(c.balance, c.spent) < 15;

function Jar({ cat, color, onOpen }: { cat: MonthCategory; color: string; onOpen: () => void }) {
  const over = cat.balance < 0;
  const low = isLow(cat);
  const pct = over ? 0 : fillPercent(cat.balance, cat.spent);
  const leftText = over ? money(cat.balance, { whole: true }) : cat.budgeted > 0 && cat.balance === 0 ? 'Empty' : money(cat.balance, { whole: true });
  return (
    <button
      className="jar"
      onClick={onOpen}
      aria-label={`${cat.name}: ${over ? `overspent by ${money(-cat.balance)}` : `${money(cat.balance)} left`}. Open jar.`}
    >
      <div className="lid" />
      <div className={`glass ${over ? 'over' : ''}`}>
        <div className="fill" style={{ height: `${pct}%`, background: color }} />
      </div>
      <span className="name">{cat.name}</span>
      <span className={`left ${over ? 'over' : ''}`} style={low ? { color: 'var(--low)' } : undefined}>
        {leftText}
      </span>
    </button>
  );
}

function JarBar({ cat, color, onOpen }: { cat: MonthCategory; color: string; onOpen: () => void }) {
  const over = cat.balance < 0;
  const low = isLow(cat);
  const had = cat.balance - cat.spent; // what was in the jar this month
  const pct = over ? 100 : fillPercent(cat.balance, cat.spent);
  const detail = over
    ? `Over by ${money(-cat.balance, { whole: true })}`
    : had > 0
      ? `${money(cat.balance, { whole: true })} left of ${money(had, { whole: true })}`
      : 'Nothing in this jar';
  return (
    <button className="jar-bar" onClick={onOpen} aria-label={`${cat.name}: ${detail}. Open jar.`}>
      <span className="spread">
        <span className="name">{cat.name}</span>
        <span>
          <span className={`left ${over ? 'over' : ''}`} style={low ? { color: 'var(--low)' } : undefined}>
            {over ? `${money(-cat.balance, { whole: true })} over` : money(cat.balance, { whole: true })}
          </span>
          {!over && had > 0 && <span className="of"> of {money(had, { whole: true })}</span>}
        </span>
      </span>
      <span className={`track ${over ? 'over' : ''}`} aria-hidden="true">
        {pct > 0 && <span className="bar" style={{ width: `${pct}%`, background: over ? 'var(--over)' : color }} />}
      </span>
    </button>
  );
}

type View = 'jars' | 'list';
const VIEW_KEY = 'budgetier-jars-view';
function useJarsView() {
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'jars';
    } catch {
      return 'jars';
    }
  });
  const choose = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable: the choice lasts for this visit */
    }
  };
  return [view, choose] as const;
}

export function JarsPage() {
  const [view, setView] = useJarsView();
  const [month, setMonth] = useState(currentMonth());
  const [openJar, setOpenJar] = useState<string | null>(null);
  const { data, isLoading, error } = useMonth(month);
  const canPrev = data?.months.includes(shiftMonth(month, -1)) ?? true;
  const canNext = data?.months.includes(shiftMonth(month, 1)) ?? true;
  const toBudget = data?.toBudget ?? 0;
  const all = data?.groups.flatMap((g) => g.categories) ?? [];
  const overCount = all.filter((c) => c.balance < 0).length;
  const lowCount = all.filter(isLow).length;
  const suggestions = useOpenSuggestions();
  const suggestionCount = suggestions.data?.length ?? 0;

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
          <Link className="icon-btn" aria-label="Manage jars" to="/manage">
            <Icon name="sliders" size={18} />
          </Link>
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
        <div className={`hero ${toBudget < 0 ? 'over' : ''}`} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div className="spread">
            <div className="row" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
              <span className="eyebrow">{toBudget < 0 ? 'More in jars than you have' : 'Money waiting for a jar'}</span>
              <span className="big">{money(toBudget)}</span>
            </div>
            {toBudget > 0 || overCount > 0 ? (
              <Link className="btn honey" to={`/fill?month=${month}`}>
                Fill jars
              </Link>
            ) : null}
          </div>
          {(overCount > 0 || lowCount > 0) && (
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {overCount > 0 && <span className="status-chip over">{overCount} jar{overCount > 1 ? 's' : ''} overspent</span>}
              {lowCount > 0 && <span className="status-chip low">{lowCount} running low</span>}
            </div>
          )}
          {toBudget < 0 && <span className="eyebrow">Take {money(-toBudget)} out of some jars so the money adds up.</span>}
        </div>
      )}

      {suggestionCount > 0 && (
        <Link to="/suggestions" className="card warm row" style={{ textDecoration: 'none', color: 'inherit', gap: 12, padding: '10px 14px' }}>
          <span className="waiting-dot" aria-hidden="true">{suggestionCount}</span>
          <span style={{ flex: 1 }}>
            Your agent has {suggestionCount} suggestion{suggestionCount > 1 ? 's' : ''} for your jars
          </span>
          <Icon name="right" size={16} />
        </Link>
      )}

      {data && (
        <div className="segmented view-toggle" role="group" aria-label="Show jars as">
          <button aria-pressed={view === 'jars'} onClick={() => setView('jars')}>
            <Icon name="jar" size={16} /> Jars
          </button>
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}>
            <Icon name="bars" size={16} /> List
          </button>
        </div>
      )}

      {isLoading && <p className="empty">Opening the jars…</p>}

      {data?.groups.map((g, gi) => {
        const left = g.categories.reduce((a, c) => a + c.balance, 0);
        return (
          <section key={g.id} className="jar-group" aria-labelledby={`g-${g.id}`}>
            <div className="spread">
              <h2 id={`g-${g.id}`} className="label">
                {g.name}
              </h2>
              <span className="label" style={{ letterSpacing: 0, color: left < 0 ? 'var(--over)' : undefined }}>
                {left < 0 ? `${money(-left, { whole: true })} over` : `${money(left, { whole: true })} left`}
              </span>
            </div>
            {view === 'list' ? (
              <div className="jar-bars">
                {g.categories.map((c, ci) => (
                  <JarBar key={c.id} cat={c} color={FILLS[(gi + ci) % FILLS.length]} onOpen={() => setOpenJar(c.id)} />
                ))}
              </div>
            ) : (
              <div className="jars">
                {g.categories.map((c, ci) => (
                  <Jar key={c.id} cat={c} color={FILLS[(gi + ci) % FILLS.length]} onOpen={() => setOpenJar(c.id)} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      <JarSheet month={month} jarId={openJar} onClose={() => setOpenJar(null)} />
    </>
  );
}
