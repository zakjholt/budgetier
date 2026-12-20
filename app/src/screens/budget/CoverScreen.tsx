// Cover overspending one category at a time. Each step shows how much a
// category is over and a short list of places to take the money from: To
// budget first, then categories in the same group, then the ones with the
// most left. A search finds any other category that still has money. Tap
// several sources to split the cover; they give in the order they were
// tapped, each as much as it can, until the overspending is covered.
import type { TFunction } from 'i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { amountToInteger, currencyToAmount, integerToAmount } from '@actual-app/core/shared/util';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';

import { useChanges } from '../../changes/ChangesProvider';
import { mergeCells, type Cell } from '../../changes/model';
import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Button, Field, IconButton, Input, Money, cx } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

import { rankSources, setAsideCategories, useBalances, useBillsDue, type Source } from './coverSources';

const SUGGESTED = 3;

export type CoverState = { month: string; ids: string[] };

/**
 * The toast once covering is done. A category that was only partly covered
 * says so, with what's still over, so it never reads as done while it's red.
 */
export function coverDone(
  t: TFunction,
  covered: string[],
  short: Array<{ name: string; left: number }>,
  money: (n: number) => string,
): string {
  if (covered.length === 1 && short.length === 1) {
    return t('Covered part of {{name}}. It’s still over by {{left}}.', { name: short[0].name, left: money(short[0].left) });
  }
  const all = covered.length === 1 ? t('Covered {{name}}.', { name: covered[0] }) : t('Covered {{count}} categories.', { count: covered.length });
  if (short.length === 0) return all;
  return short.length === 1
    ? `${all} ${t('{{name}} is still over by {{left}}.', { name: short[0].name, left: money(short[0].left) })}`
    : `${all} ${t('{{count}} of them are still over.', { count: short.length })}`;
}

/**
 * Split `need` across the picked sources in tap order. Each gives as much as
 * it can, or at most the amount typed for it.
 */
export function allocate(need: number, picked: string[], left: Record<string, number>, typed: Record<string, number> = {}) {
  const takes: Record<string, number> = {};
  let rest = need;
  for (const id of picked) {
    const take = Math.max(0, Math.min(left[id] ?? 0, rest, typed[id] ?? Infinity));
    takes[id] = take;
    rest -= take;
  }
  return { takes, covered: need - rest };
}

export function CoverScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormat();
  const { recordBudget } = useChanges();
  const showError = useShowError();
  const location = useLocation();
  const state = (location.state ?? null) as CoverState | null;
  const month = state?.month ?? monthUtils.currentMonth();
  const queue = state?.ids ?? [];

  const { data: { list: all, grouped: groups } = { list: [], grouped: [] } } = useCategories();
  const categories = useMemo(() => all.filter(c => !c.is_income), [all]);
  const { balances, ready } = useBalances(month, categories);

  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  // Amounts typed for sources, to take less than all a source can give.
  const [typed, setTyped] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  // Every move made here, recorded as one change with one Undo when the
  // screen closes, however it closes.
  const moves = useRef<Cell[][]>([]);
  const names = useRef<string[]>([]);
  // Categories this screen only partly covered, with what's still over.
  const short = useRef<Array<{ name: string; left: number }>>([]);
  const recorded = useRef(false);
  const record = useRef(() => {});
  record.current = () => {
    if (recorded.current) return;
    const cells = mergeCells(moves.current);
    if (cells.length === 0) return;
    recorded.current = true;
    const covered = names.current;
    recordBudget(cells, {
      label: covered.length === 1 ? t('Cover {{name}}', { name: covered[0] }) : t('Cover {{count}} categories', { count: covered.length }),
      done: coverDone(t, covered, short.current, n => format(n, 'financial')),
      source: 'cover',
      month,
    });
  };
  useEffect(() => () => record.current(), []);

  // Skip anything already covered by the time its turn comes.
  const position = useMemo(() => {
    if (!ready) return step;
    let i = step;
    while (i < queue.length && (balances[queue[i]] ?? 0) >= 0) i++;
    return i;
  }, [balances, queue, ready, step]);
  const currentId = queue[position];
  const current = categories.find(c => c.id === currentId);
  const need = Math.max(0, -(balances[currentId] ?? 0));
  const later = queue.slice(position + 1).filter(id => (balances[id] ?? 0) < 0);
  const nextName = categories.find(c => c.id === later[0])?.name;

  const groupName = (id: string) => groups.find(g => g.id === id)?.name ?? '';
  const visible = categories.filter(c => !c.hidden && !groups.find(g => g.id === c.group)?.hidden);

  // Savings, savings goals and bills still due this month are kept out of
  // the suggestions; they can still be found with search.
  const billsDue = useBillsDue(month);
  const setAside = useMemo(() => setAsideCategories(categories, groupName, billsDue ?? new Set()), [categories, groups, billsDue]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every place the money could come from, best first.
  const ranked: Source[] = current ? rankSources(current, visible, balances, setAside, t('To budget')) : [];

  const suggested = ranked.filter(s => !setAside.has(s.id)).slice(0, SUGGESTED);
  const shown = [...suggested, ...extra.map(id => ranked.find(s => s.id === id)).filter((s): s is Source => !!s && !suggested.includes(s))];
  const more = ranked.filter(s => !shown.includes(s));
  const emptyCount = visible.filter(c => c.id !== currentId && (balances[c.id] ?? 0) <= 0).length;

  const left = Object.fromEntries(ranked.map(s => [s.id, s.left]));
  const { takes, covered } = allocate(need, picked, left, typed);

  function reset() {
    setPicked([]);
    setExtra([]);
    setTyped({});
  }

  // Start each category with the best source already picked, so covering is
  // one tap. Tapping it again, or another source, changes the pick.
  const best = suggested[0]?.id;
  const prePicked = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !billsDue || !current || !best || prePicked.current === current.id) return;
    prePicked.current = current.id;
    setPicked([best]);
  }, [ready, billsDue, current, best]);

  function finish() {
    record.current();
    navigate(-1);
  }

  function toggle(id: string) {
    haptic('tick');
    setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
    setTyped(({ [id]: _dropped, ...rest }) => rest);
  }

  async function cover() {
    if (!current) return;
    setBusy(true);
    let moved = false;
    try {
      for (const id of picked) {
        const amount = takes[id];
        if (amount > 0) {
          const { changes } = (await send('budgetier/run' as never, {
            name: 'budget/cover-overspending',
            args: { month, to: current.id, from: id, amount, currencyCode: format.currency.code },
          } as never)) as { changes: Cell[] };
          moves.current.push(changes);
          if (!moved) names.current = [...names.current, current.name];
          moved = true;
        }
      }
    } catch (e) {
      showError(
        moved
          ? t('Only part of {{name}} was covered. The rest didn’t go through.', { name: current.name })
          : t('Couldn’t cover {{name}}. Nothing was moved.', { name: current.name }),
        e,
      );
      return;
    } finally {
      setBusy(false);
    }
    if (moved && covered < need) short.current = [...short.current, { name: current.name, left: need - covered }];
    haptic('confirm');
    reset();
    if (later.length === 0) finish();
    else setStep(position + 1);
  }

  function skip() {
    reset();
    if (later.length === 0) finish();
    else setStep(position + 1);
  }

  // Nothing (left) to cover: go back to the budget.
  useEffect(() => {
    if (ready && !current && categories.length) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, current, categories.length]);

  const total = queue.length;
  const index = Math.min(position, total - 1);
  const percent = need > 0 ? Math.round((covered / need) * 100) : 0;

  return (
    <div className="s-screen s-cover" data-testid="cover-screen">
      <div className="s-cover-head">
        <IconButton icon="x" label={t('Close')} onClick={() => finish()} />
        <div className="s-cover-steps" aria-hidden="true">
          {queue.map((id, i) => (
            <span key={id} className={cx(i <= index && 's-cover-step-on')} />
          ))}
        </div>
        <span className="s-mono t-dim">{t('{{n}} of {{total}}', { n: index + 1, total })}</span>
      </div>

      <main key={current?.id} className="s-screen-body s-step-in">
        {current && (
          <>
            <div className="s-cover-need">
              <span className="t-dim">{t('{{name}} is over by', { name: current.name })}</span>
              <Money value={need} tone="flare" className="s-cover-amount" testId="cover-need" />
            </div>

            <div className="s-cover-label">
              <span>{t('Take it from')}</span>
              <span>{t('Tap more than one to split it')}</span>
            </div>

            <div className="s-cover-list" role="group" aria-label={t('Take it from')}>
              {shown.length === 0 && <div className="s-cover-none">{t('No other category has money left this month.')}</div>}
              {shown.map(s => {
                const on = picked.includes(s.id);
                const take = takes[s.id] ?? 0;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={cx('s-cover-source', on && 's-cover-source-on')}
                    aria-pressed={on}
                    onClick={() => toggle(s.id)}
                    data-testid={`source-${s.name}`}
                  >
                    <span className="s-cover-box">{on && <Icon name="check" size={14} />}</span>
                    <span className="s-cover-source-text">
                      <span>{s.name}</span>
                      <span className="t-dim">
                        {on ? t('{{amount}} left', { amount: format(s.left, 'financial') }) : s.group ? groupName(s.group) : t('Not yet budgeted')}
                      </span>
                    </span>
                    {on ? (
                      <span className="s-cover-take s-mono" data-testid="take">
                        {take > 0 ? format(take, 'financial') : t('Not needed')}
                      </span>
                    ) : (
                      <Money value={s.left} tone="volt" />
                    )}
                  </button>
                );
              })}
              {more.length > 0 && (
                <button type="button" className="s-cover-more" onClick={() => setSearching(true)}>
                  <Icon name="search" size={16} />
                  <span>{t('Search {{count}} more with money left', { count: more.length })}</span>
                </button>
              )}
            </div>

            <div className="s-cover-progress">
              <div className="s-row">
                <span className="t-dim" style={{ flex: 1 }}>
                  {t('Covered')}
                </span>
                {picked.length > 0 && (
                  <button type="button" className="s-cover-set" onClick={() => setEditing(true)} data-testid="cover-amounts">
                    {t('Set amounts')}
                  </button>
                )}
                <span className={cx('s-mono', covered >= need ? 't-volt' : 't-dim')} data-testid="covered">
                  {t('{{covered}} of {{need}}', { covered: format(covered, 'financial'), need: format(need, 'financial') })}
                </span>
              </div>
              <div className="s-cover-bar">
                <span style={{ width: `${percent}%` }} />
              </div>
            </div>
          </>
        )}
      </main>

      <div className="s-cover-foot">
        <Button variant="primary" block disabled={!current || covered <= 0} busy={busy} onClick={cover}>
          {nextName ? t('Cover and go to {{name}}', { name: nextName }) : t('Cover')}
        </Button>
        <Button variant="ghost" block onClick={skip} disabled={busy || !current}>
          {later.length ? t('Skip for now') : t('Leave it for now')}
        </Button>
      </div>

      {editing && current && (
        <CoverAmounts
          need={need}
          sources={picked.map(id => ranked.find(s => s.id === id)).filter((s): s is Source => !!s)}
          takes={takes}
          onSave={amounts => {
            setTyped(amounts);
            setEditing(false);
          }}
          onClose={() => setEditing(false)}
        />
      )}

      {searching && current && (
        <SourceSearch
          need={need - covered}
          target={current.name}
          sources={more}
          emptyCount={emptyCount}
          groupName={groupName}
          groupOrder={groups.map(g => g.id)}
          onPick={id => {
            setExtra(e => [...e, id]);
            setPicked(p => (p.includes(id) ? p : [...p, id]));
            setSearching(false);
          }}
          onClose={() => setSearching(false)}
        />
      )}
    </div>
  );
}

function SourceSearch({
  need,
  target,
  sources,
  emptyCount,
  groupName,
  groupOrder,
  onPick,
  onClose,
}: {
  need: number;
  target: string;
  sources: Source[];
  emptyCount: number;
  groupName: (id: string) => string;
  groupOrder: string[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = sources.filter(s => !q || s.name.toLowerCase().includes(q) || groupName(s.group).toLowerCase().includes(q));
  const byGroup = new Map<string, Source[]>();
  for (const s of matches) byGroup.set(s.group, [...(byGroup.get(s.group) ?? []), s]);
  const order = [...byGroup.keys()].sort((a, b) => groupOrder.indexOf(a) - groupOrder.indexOf(b));

  return (
    <Sheet title={t('Cover {{name}} from', { name: target })} onClose={onClose} testId="cover-search">
      <div className="s-cover-search">
        <span className="s-mono t-flare">{t('{{amount}} to go', { amount: format(Math.max(0, need), 'financial') })}</span>
        <Input
          autoFocus
          placeholder={t('Search categories')}
          aria-label={t('Search categories')}
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      </div>
      {order.map(g => (
        <div key={g || 'to-budget'}>
          {g && <div className="s-cover-group">{groupName(g)}</div>}
          {byGroup.get(g)!.map(s => (
            <button key={s.id} type="button" className="s-option" onClick={() => onPick(s.id)}>
              <span style={{ flex: 1 }}>{s.name}</span>
              <Money value={s.left} tone="volt" />
            </button>
          ))}
        </div>
      ))}
      {matches.length === 0 && <div className="s-cover-none">{t('No category with money left matches.')}</div>}
      {emptyCount > 0 && (
        <div className="s-cover-hidden t-dim">{t('{{count}} categories with nothing left are hidden.', { count: emptyCount })}</div>
      )}
    </Sheet>
  );
}

/**
 * How much to take from each picked source. A typed amount is the most that
 * source gives; an empty one gives what it can, as before.
 */
function CoverAmounts({
  need,
  sources,
  takes,
  onSave,
  onClose,
}: {
  need: number;
  sources: Source[];
  takes: Record<string, number>;
  onSave: (amounts: Record<string, number>) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [text, setText] = useState<Record<string, string>>(() =>
    Object.fromEntries(sources.map(s => [s.id, String(integerToAmount(takes[s.id] ?? 0))])),
  );
  const [problem, setProblem] = useState<string | null>(null);

  const save = () => {
    const amounts: Record<string, number> = {};
    for (const s of sources) {
      const raw = (text[s.id] ?? '').trim();
      if (!raw) continue;
      const parsed = currencyToAmount(raw);
      if (parsed == null || Number.isNaN(parsed) || parsed < 0) return setProblem(t('Type an amount for {{name}}, like 20.00.', { name: s.name }));
      const cents = amountToInteger(parsed);
      if (cents > s.left) return setProblem(t('{{name}} has {{left}} left.', { name: s.name, left: format(s.left, 'financial') }));
      amounts[s.id] = cents;
    }
    onSave(amounts);
  };

  return (
    <Sheet title={t('How much from each')} onClose={onClose} testId="cover-amounts-sheet">
      <form
        className="s-form"
        onSubmit={e => {
          e.preventDefault();
          save();
        }}
      >
        <p className="s-hint">{t('The overspending is {{need}}. Leave one empty to take what it can.', { need: format(need, 'financial') })}</p>
        {sources.map(s => (
          <Field key={s.id} label={s.name} hint={t('{{left}} left', { left: format(s.left, 'financial') })}>
            <Input
              inputMode="decimal"
              className="s-input-money"
              value={text[s.id] ?? ''}
              onChange={e => {
                setText(v => ({ ...v, [s.id]: e.target.value }));
                setProblem(null);
              }}
              aria-label={t('Take from {{name}}', { name: s.name })}
              data-testid={`cover-amount-${s.name}`}
            />
          </Field>
        ))}
        {problem && (
          <span className="s-error" role="alert">
            {problem}
          </span>
        )}
        <Button type="submit" variant="primary" block data-testid="cover-amounts-save">
          {t('Use these amounts')}
        </Button>
      </form>
    </Sheet>
  );
}
