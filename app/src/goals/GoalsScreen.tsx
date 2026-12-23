// A category's goals, kept as #template and #goal lines in its notes, the way
// desktop Actual reads them. "Add a goal" asks what the money is for, then
// shows a sentence to fill in. Saving changes only the one line it is about.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useNotes } from '@actual-app/web/src/hooks/useNotes';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { haptic } from '../ui/haptics';
import { GoalLinesError, automationsAsNote, noteAsAutomations, removeAutomationLine } from './automationGoals';
import { fillOrder, type GoalRow } from './goalLimit';
import { monthValues } from '../assistant/tools';
import { availableIn } from './fill';
import { useGoalLimit, useGoalPlan } from './useGoalPlan';
import { latestGoalsNote, writeGoalsNote } from './goalStore';
import { Icon, type IconName } from '../ui/icons';
import { Banner, Button, Empty, Header, Input, Label, Money, Screen, Select, cx } from '../ui/kit';

import {
  addGoalLine,
  formatAmount,
  formatGoalLine,
  goalPriority,
  noteGoals,
  parseAmountInput,
  removeGoalLine,
  replaceGoalLine,
  type GoalForm,
  type GoalKind,
  type NoteGoal,
} from './goalLines';

type Mode = { step: 'list' } | { step: 'pick'; editing?: NoteGoal } | { step: 'edit'; form: GoalForm; editing?: NoteGoal };

const KINDS: Array<{ kind: Exclude<GoalKind, 'custom'>; icon: IconName }> = [
  { kind: 'monthly', icon: 'repeat' },
  { kind: 'by', icon: 'calendar' },
  { kind: 'build', icon: 'dashboard' },
  { kind: 'upTo', icon: 'arrowUp' },
  { kind: 'average', icon: 'reports' },
  { kind: 'schedule', icon: 'receipt' },
  { kind: 'percent', icon: 'bank' },
  { kind: 'goal', icon: 'budget' },
  { kind: 'remainder', icon: 'split' },
];
/** The kinds most budgets need; the rest wait behind "Something else". */
const COMMON_KINDS = new Set<GoalKind>(['monthly', 'by', 'upTo', 'percent']);

function useKindText() {
  const { t } = useTranslation();
  return (kind: GoalKind) =>
    ({
      monthly: { title: t('A bill or expense every month'), sub: t('Phone, streaming, the gym') },
      by: { title: t('Saving up by a date'), sub: t('A trip, a gift, a bill due once a year') },
      build: { title: t('Building up to a target'), sub: t('A set amount every month until it reaches a balance') },
      upTo: { title: t('Keeping it topped up'), sub: t('Groceries, fuel, spending money') },
      average: { title: t('What I usually spend'), sub: t('Utilities and other bills that change') },
      schedule: { title: t('A scheduled bill'), sub: t('Rent or a loan payment you track as a schedule') },
      percent: { title: t('A share of my income'), sub: t('Savings, giving, investing') },
      goal: { title: t('A long-term savings target'), sub: t('An emergency fund that grows over time') },
      remainder: { title: t('Whatever is left over'), sub: t('Gets what remains after your other goals') },
      custom: { title: t('Written by hand'), sub: '' },
    })[kind];
}

function blank(kind: Exclude<GoalKind, 'custom'>, defaultPriority: number): GoalForm {
  const nextYear = monthUtils.addMonths(monthUtils.currentMonth(), 12);
  switch (kind) {
    case 'monthly':
      return { kind, amount: 0, priority: defaultPriority };
    case 'upTo':
      return { kind, amount: 0, hold: false, priority: defaultPriority };
    case 'build':
      return { kind, amount: 0, target: 0, hold: true, priority: defaultPriority };
    case 'by':
      return { kind, amount: 0, month: nextYear, yearly: false, priority: defaultPriority };
    case 'percent':
      return { kind, percent: 10, source: 'all income', priority: defaultPriority };
    case 'schedule':
      return { kind, name: '', priority: defaultPriority };
    case 'average':
      return { kind, months: 3, priority: defaultPriority };
    case 'goal':
      return { kind, amount: 0 };
    case 'remainder':
      return { kind };
  }
}

/** One plain sentence for a goal, as the list shows it. */
export function useSentence() {
  const { t } = useTranslation();
  const format = useFormat();
  const money = (n: number) => format(Math.round(n * 100), 'financial');
  return (form: GoalForm) => {
    switch (form.kind) {
      case 'monthly':
        return t('Set aside {{amount}} every month', { amount: money(form.amount) });
      case 'by':
        return form.yearly
          ? t('Save {{amount}} by {{month}}, then again every year', { amount: money(form.amount), month: monthUtils.format(form.month, 'MMMM yyyy') })
          : t('Save {{amount}} by {{month}}', { amount: money(form.amount), month: monthUtils.format(form.month, 'MMMM yyyy') });
      case 'upTo':
        return form.hold
          ? t('Top it up to {{amount}} each month, keeping anything above it', { amount: money(form.amount) })
          : t('Top it up to {{amount}} each month', { amount: money(form.amount) });
      case 'build':
        return form.hold
          ? t('Put {{amount}} in every month until it reaches {{target}}, keeping anything above it', {
              amount: money(form.amount),
              target: money(form.target),
            })
          : t('Put {{amount}} in every month until it reaches {{target}}', { amount: money(form.amount), target: money(form.target) });
      case 'percent':
        return t('Set aside {{percent}}% of {{source}}', { percent: form.percent, source: form.source });
      case 'schedule':
        return t('Cover the {{name}} schedule', { name: form.name });
      case 'average':
        return t('Budget the average of the last {{n}} months', { n: form.months });
      case 'goal':
        return t('Build up a balance of {{amount}}', { amount: money(form.amount) });
      case 'remainder':
        return t('Give it whatever is left over');
      case 'custom':
        return form.text;
    }
  };
}

export function GoalsScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const month = params.get('month') ?? monthUtils.currentMonth();
  // Opened to add a goal (from the category sheet or the plan): start on what it's for, and go back once it's saved.
  const fresh = params.get('new') === '1';
  const dispatch = useDispatch();
  const [goalsFlag, setGoalsFlag] = useSyncedPref('flags.goalTemplatesEnabled' as never) as unknown as [string | boolean | undefined, (v: string) => void];
  const [budgetTypePref] = useSyncedPref('budgetType');
  const budgetType = budgetTypePref === 'tracking' ? 'tracking' : 'envelope';
  const { data: { list = [] } = { list: [] } } = useCategories();
  const category = list.find(c => c.id === id);
  const fromAutomations = category?.template_settings?.source === 'ui';
  const notesText = useNotes(id);
  // Goals kept as budget automations are shown as goal lines too, and saved back as automations.
  const [automationsText, setAutomationsText] = useState<string | null>(null);
  useEffect(() => {
    if (!fromAutomations) return;
    let live = true;
    void automationsAsNote(category?.goal_def).then(text => live && setAutomationsText(text));
    return () => {
      live = false;
    };
  }, [fromAutomations, category?.goal_def]);
  const note = fromAutomations ? automationsText : notesText;
  const goals = useMemo(() => noteGoals(note ?? ''), [note]);
  const sentence = useSentence();
  const kindText = useKindText();
  const [mode, setMode] = useState<Mode>(fresh ? { step: 'pick' } : { step: 'list' });
  const [allKinds, setAllKinds] = useState(false);
  const limitInfo = useGoalLimit(budgetType);
  const plan = useGoalPlan(month, limitInfo.normal, sentence);
  // A category with no goals goes straight to what its money is for, once.
  const [autoPicked, setAutoPicked] = useState(fresh);
  useEffect(() => {
    if (autoPicked || note == null) return;
    setAutoPicked(true);
    if (goals.length === 0) setMode({ step: 'pick' });
  }, [autoPicked, note, goals.length]);

  // New goals go after the other numbered goals, but before the leftover
  // top-ups at the end, which those top-ups then follow.
  const priorityFor = useMemo(() => {
    const refillOnly = new Map<number, boolean>();
    for (const c of list) {
      if (!c.goal_def) continue;
      try {
        for (const tpl of JSON.parse(c.goal_def) as Array<{ priority?: number | null; type?: string; directive?: string; monthly?: number | null }>) {
          if (tpl.directive !== 'template' || typeof tpl.priority !== 'number' || tpl.priority <= 0) continue;
          const refill = tpl.type === 'refill' || (tpl.type === 'simple' && tpl.monthly == null) || tpl.type === 'limit';
          refillOnly.set(tpl.priority, (refillOnly.get(tpl.priority) ?? true) && refill);
        }
      } catch {
        // A goal Actual couldn't read has no priority to go by.
      }
    }
    const numbers = [...refillOnly.keys()].sort((a, b) => a - b);
    let at = numbers.length;
    while (at > 0 && refillOnly.get(numbers[at - 1])) at--;
    const last = numbers.length ? numbers[numbers.length - 1] : 0;
    // The first of the trailing top-ups, or none.
    const firstLeftover = at < numbers.length ? numbers[at] : null;
    return (kind: Exclude<GoalKind, 'custom'>) => {
      if (kind === 'upTo' || firstLeftover == null) return { priority: last + 1, bump: null as number | null };
      return { priority: firstLeftover, bump: firstLeftover };
    };
  }, [list]);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const usedPriorities = useMemo(() => {
    const set = new Set<number>();
    for (const c of list) {
      if (!c.goal_def) continue;
      try {
        for (const tpl of JSON.parse(c.goal_def) as Array<{ priority?: number | null }>) {
          if (typeof tpl.priority === 'number' && tpl.priority > 0) set.add(tpl.priority);
        }
      } catch {
        // A goal Actual couldn't read has no priority to show.
      }
    }
    return [...set].sort((a, b) => a - b);
  }, [list]);

  async function checkProblems(c: CategoryEntity) {
    const result = (await send('budget/check-templates')) as { pre?: string } | null;
    const lines = (result?.pre ?? '').split('\n\n').filter(p => p.startsWith(`${c.name}: `));
    setProblems(lines.map(p => p.slice(c.name.length + 2)));
  }

  useEffect(() => {
    if (category && goals.length) void checkProblems(category);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category?.id, goals.length > 0]);

  async function write(next: string | null, added = false) {
    if (!category) return;
    if (next == null) {
      setError(t('These notes changed while you were editing. Open the goal again to see the latest.'));
      return;
    }
    setError(null);
    try {
      await writeGoalsNote(category.id, fromAutomations, next);
    } catch (e) {
      if (!(e instanceof GoalLinesError)) throw e;
      setError(t("Actual can't use this goal: {{lines}}", { lines: e.lines.join(', ') }));
      return;
    }
    await checkProblems(category);
    haptic('confirm');
    const firstOn = String(goalsFlag) !== 'true';
    if (firstOn) setGoalsFlag('true');
    if (added) {
      dispatch(
        addNotification({
          notification: { type: 'message', message: firstOn ? t('Goal saved. Goals are on for this budget now.') : t('Goal saved.') },
        }),
      );
    }
    if (added && fresh) {
      navigate(-1);
      return;
    }
    setMode({ step: 'list' });
  }

  async function latestNote() {
    return latestGoalsNote(id, fromAutomations);
  }

  async function save(form: GoalForm, editing?: NoteGoal, bump?: number | null) {
    // A new goal placed before the leftover top-ups moves them one number down first.
    if (!editing && bump != null && 'priority' in form && form.priority === bump) {
      try {
        await bumpFrom(bump, list);
      } catch {
        setError(t('Couldn’t make room in the order for this goal. Pick its number below and try again.'));
        return;
      }
    }
    const line = formatGoalLine(form);
    const current = await latestNote();
    await write(editing ? replaceGoalLine(current, editing.index, editing.line, line) : addGoalLine(current, line), !editing);
  }

  async function remove(editing: NoteGoal) {
    const current = await latestNote();
    await write((fromAutomations ? removeAutomationLine : removeGoalLine)(current, editing.index, editing.line));
  }

  const back = () => {
    if (mode.step === 'list') return navigate(-1);
    if (mode.step === 'edit' && !mode.editing) return setMode({ step: 'pick' });
    // Straight to the kind picker with nothing to list: back leaves.
    if (mode.step === 'pick' && !mode.editing && (fresh || goals.length === 0)) return navigate(-1);
    setMode({ step: 'list' });
  };
  const title =
    mode.step === 'pick' ? t('New goal') : mode.step === 'edit' ? (mode.editing ? t('Edit goal') : t('New goal')) : t('Goals');

  if (!category) {
    return (
      <Screen header={<Header back title={t('Goals')} />}>
        <Empty icon="budget" title={t('This category no longer exists.')} />
      </Screen>
    );
  }

  return (
    <Screen header={<Header back={back} backLabel={t('Back')} title={title} />} testId="goals-screen" className="s-goals">
      <div className="s-goals-cat">
        <Label>{category.name}</Label>
      </div>

      {mode.step === 'list' && (
        <div className="s-step-in">
          <>
              {problems.length > 0 && (
                <div className="s-goals-pad">
                  <Banner tone="flare" icon="alert">
                    <span data-testid="goal-problems">
                      {t("Actual can't use this:")} {problems.join(' · ')}
                    </span>
                  </Banner>
                </div>
              )}
              {note == null ? null : goals.length === 0 ? (
                <Empty icon="budget" title={t('No goals yet')}>
                  {t('A goal tells the budget how much this category needs, and fills it for you.')}
                </Empty>
              ) : (
                <div className="s-goals-list" data-testid="goal-list">
                  {goals.map(g => {
                    const p = goalPriority(g.form);
                    return (
                      <button
                        key={`${g.index}:${g.line}`}
                        type="button"
                        className="s-goal-row"
                        onClick={() =>
                          setMode(g.form.kind === 'custom' ? { step: 'edit', form: g.form, editing: g } : { step: 'edit', form: g.form, editing: g })
                        }
                        data-testid="goal-row"
                      >
                        <span className="s-goal-row-text">
                          <span>{sentence(g.form)}</span>
                          <span className="s-mono t-dim">{g.line.substring(g.line.indexOf('#')).trim()}</span>
                        </span>
                        {p != null && <span className="s-goal-prio">{t('P{{n}}', { n: p })}</span>}
                        <Icon name="chevronRight" size={16} className="t-dim" />
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="s-goals-pad">
                <Button variant="primary" icon="plus" block onClick={() => setMode({ step: 'pick' })}>
                  {t('Add a goal')}
                </Button>
                {error && <p className="s-error">{error}</p>}
                <p className="s-hint">
                  {fromAutomations
                    ? t("This category's goals are saved as budget automations, so desktop Actual uses them too.")
                    : t("Goals are saved as lines in this category's notes, so desktop Actual uses them too.")}
                </p>
              </div>
            </>
        </div>
      )}

      {mode.step === 'pick' && (
        <div className="s-step-in s-goals-pad">
          <h2 className="s-goals-q">{t("What's this money for?")}</h2>
          <div className="s-goals-kinds">
            {KINDS.filter(k => allKinds || COMMON_KINDS.has(k.kind) || mode.editing?.form.kind === k.kind).map(k => {
              const text = kindText(k.kind);
              return (
                <button
                  key={k.kind}
                  type="button"
                  className="s-goal-kind"
                  onClick={() =>
                    setMode({
                      step: 'edit',
                      editing: mode.editing,
                      form: mode.editing ? carry(mode.editing.form, k.kind) : blank(k.kind, priorityFor(k.kind).priority),
                    })
                  }
                >
                  <span className="s-goal-kind-icon">
                    <Icon name={k.icon} size={18} />
                  </span>
                  <span className="s-goal-row-text">
                    <span>{text.title}</span>
                    <span className="t-dim">{text.sub}</span>
                  </span>
                  <Icon name="chevronRight" size={16} className="t-dim" />
                </button>
              );
            })}
            {!allKinds && (
              <button type="button" className="s-goal-kind" onClick={() => setAllKinds(true)} data-testid="goal-kinds-more">
                <span className="s-goal-kind-icon">
                  <Icon name="more" size={18} />
                </span>
                <span className="s-goal-row-text">
                  <span>{t('Something else')}</span>
                  <span className="t-dim">{t('A target balance, what you usually spend, a scheduled bill, or whatever is left')}</span>
                </span>
                <Icon name="chevronDown" size={16} className="t-dim" />
              </button>
            )}
          </div>
        </div>
      )}

      {mode.step === 'edit' && (
        <GoalEditor
          key={mode.editing?.line ?? mode.form.kind}
          form={mode.form}
          editing={mode.editing}
          kindTitle={kindText(mode.form.kind).title}
          usedPriorities={usedPriorities}
          incomeCategories={list.filter(c => c.is_income && !c.hidden).map(c => c.name)}
          error={error}
          onChangeKind={() => setMode({ step: 'pick', editing: mode.editing })}
          onSave={form => save(form, mode.editing, form.kind === 'custom' ? null : priorityFor(form.kind as Exclude<GoalKind, 'custom'>).bump)}
          fit={{ month, budgetType, categoryId: category.id, rows: plan.rows, order: plan.order, limit: limitInfo.limit, loading: plan.loading }}
          onDelete={mode.editing ? () => remove(mode.editing!) : undefined}
        />
      )}
    </Screen>
  );
}

/** Keeps the amount and priority when someone switches a goal to another kind. */
function carry(from: GoalForm, kind: Exclude<GoalKind, 'custom'>): GoalForm {
  const priority = 'priority' in from ? from.priority : 0;
  const next = blank(kind, priority);
  // A top-up's cap and a build-up's target are the same balance.
  if (from.kind === 'upTo' && next.kind === 'build') return { ...next, target: from.amount, hold: from.hold };
  if (from.kind === 'build' && next.kind === 'upTo') return { ...next, amount: from.target, hold: from.hold };
  if ('amount' in from && 'amount' in next) next.amount = from.amount;
  if ('target' in from && 'target' in next) next.target = from.target;
  return next;
}

function useSchedules() {
  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void aqlQuery(q('schedules').filter({ completed: false }).select(['name'])).then(r => {
      if (!live) return;
      const all = (r.data as Array<{ name: string | null }>).map(s => s.name).filter((n): n is string => !!n);
      setNames([...new Set(all)].sort((a, b) => a.localeCompare(b)));
    });
    return () => {
      live = false;
    };
  }, []);
  return names;
}

/** Lists numbers in use, folding runs: 1 to 6, 9. */
function numberList(used: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < used.length; i++) {
    let j = i;
    while (j + 1 < used.length && used[j + 1] === used[j] + 1) j++;
    parts.push(j - i >= 2 ? `${used[i]}–${used[j]}` : used.slice(i, j + 1).join(', '));
    i = j;
  }
  return parts.join(', ');
}

/** Top (no number), or a priority number of its own. */
function PriorityPicker({ priority, used, onChange }: { priority: number; used: number[]; onChange: (p: number) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState(priority > 0 ? String(priority) : '');
  useEffect(() => setText(priority > 0 ? String(priority) : ''), [priority]);
  const numbered = priority > 0;
  const next = (used.length ? Math.max(...used) : 0) + 1;
  return (
    <div className="s-goal-priority">
      <Label>{t('Priority')}</Label>
      <div className="s-goal-prios" role="radiogroup" aria-label={t('Priority')}>
        <button
          type="button"
          role="radio"
          aria-checked={!numbered}
          className={cx('s-goal-prio-opt', !numbered && 's-goal-prio-on')}
          onClick={() => onChange(0)}
          data-testid="goal-priority-top"
        >
          {t('Top')}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={numbered}
          className={cx('s-goal-prio-opt', numbered && 's-goal-prio-on')}
          onClick={() => !numbered && onChange(next)}
          data-testid="goal-priority-numbered"
        >
          {t('Number')}
        </button>
        {numbered && (
          <div className="s-goal-stepper">
            <button type="button" aria-label={t('Lower number')} disabled={priority <= 1} onClick={() => onChange(Math.max(1, priority - 1))}>
              <Icon name="minus" size={16} />
            </button>
            <input
              className="s-mono"
              inputMode="numeric"
              aria-label={t('Priority number')}
              data-testid="goal-priority-number"
              value={text}
              onChange={e => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
                setText(digits);
                if (Number(digits) > 0) onChange(Number(digits));
              }}
              onBlur={() => setText(String(priority))}
            />
            <button type="button" aria-label={t('Higher number')} disabled={priority >= 9999} onClick={() => onChange(priority + 1)}>
              <Icon name="plus" size={16} />
            </button>
          </div>
        )}
      </div>
      <span className="s-hint">
        {used.length
          ? t('Top goals fill first, then lower numbers before higher ones, until your monthly limit runs out. Your goals use {{list}}. Goals that share a number fill in category order.', {
              list: numberList(used),
            })
          : t('Top goals fill first, then lower numbers before higher ones, until your monthly limit runs out.')}
      </span>
    </div>
  );
}

export function AmountInput({
  value,
  onChange,
  label,
  autoFocus,
  testId,
}: {
  value: number;
  onChange: (v: number | null) => void;
  label: string;
  autoFocus?: boolean;
  testId?: string;
}) {
  const [text, setText] = useState(value > 0 ? formatAmount(value) : '');
  return (
    <Input
      autoFocus={autoFocus}
      data-testid={testId}
      onFocus={autoFocus ? e => e.currentTarget.select() : undefined}
      className="s-goal-input"
      inputMode="decimal"
      aria-label={label}
      placeholder="0.00"
      value={text}
      onChange={e => {
        setText(e.target.value);
        onChange(parseAmountInput(e.target.value));
      }}
    />
  );
}

function GoalEditor({
  form: initial,
  editing,
  kindTitle,
  usedPriorities,
  incomeCategories,
  error,
  onChangeKind,
  onSave,
  onDelete,
  fit,
}: {
  fit: FitInfo;
  form: GoalForm;
  editing?: NoteGoal;
  kindTitle: string;
  usedPriorities: number[];
  incomeCategories: string[];
  error: string | null;
  onChangeKind: () => void;
  onSave: (form: GoalForm) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState<GoalForm>(initial);
  const [amountOk, setAmountOk] = useState(!('amount' in initial) || initial.amount > 0);
  const [targetOk, setTargetOk] = useState(!('target' in initial) || initial.target > 0);
  const [busy, setBusy] = useState(false);
  const [showOrder, setShowOrder] = useState(!!editing);
  const schedules = useSchedules();
  const set = (patch: Partial<GoalForm>) => setForm(f => ({ ...f, ...patch }) as GoalForm);
  const amount = (label: string) =>
    'amount' in form ? (
      <AmountInput
        label={label}
        value={form.amount}
        onChange={v => {
          setAmountOk(v != null && v > 0);
          if (v != null) set({ amount: v });
        }}
      />
    ) : null;

  let sentence: ReactNode = null;
  let valid = true;
  switch (form.kind) {
    case 'monthly':
      sentence = (
        <>
          {t('Set aside')} {amount(t('Amount'))} {t('every month')}
        </>
      );
      valid = amountOk;
      break;
    case 'upTo':
      sentence = (
        <>
          {t('Top it up to')} {amount(t('Amount'))} {t('each month')}
          <label className="s-goal-check">
            <input type="checkbox" checked={form.hold} onChange={e => set({ hold: e.target.checked })} />
            {t('and keep anything above it')}
          </label>
        </>
      );
      valid = amountOk;
      break;
    case 'build':
      sentence = (
        <>
          {t('Put')} {amount(t('Amount'))} {t('in every month until it reaches')}{' '}
          <AmountInput
            label={t('Target')}
            value={form.target}
            onChange={v => {
              setTargetOk(v != null && v > 0);
              if (v != null) set({ target: v });
            }}
          />
          <label className="s-goal-check">
            <input type="checkbox" checked={form.hold} onChange={e => set({ hold: e.target.checked })} />
            {t('and keep anything above it')}
          </label>
        </>
      );
      valid = amountOk && targetOk;
      break;
    case 'by':
      sentence = (
        <>
          {t('Save')} {amount(t('Amount'))} {t('by')}{' '}
          <Input
            type="month"
            className="s-goal-input s-goal-month"
            aria-label={t('Month')}
            value={form.month}
            min={monthUtils.currentMonth()}
            onChange={e => /^\d{4}-\d{2}$/.test(e.target.value) && set({ month: e.target.value })}
          />
          <label className="s-goal-check">
            <input type="checkbox" checked={form.yearly} onChange={e => set({ yearly: e.target.checked })} />
            {t('and again every year')}
          </label>
        </>
      );
      valid = amountOk;
      break;
    case 'percent':
      sentence = (
        <>
          {t('Set aside')}{' '}
          <Input
            className="s-goal-input s-goal-pct"
            inputMode="decimal"
            aria-label={t('Percent')}
            defaultValue={String(form.percent)}
            onChange={e => {
              const n = Number(e.target.value.replace(',', '.'));
              set({ percent: Number.isFinite(n) ? n : 0 });
            }}
          />
          {t('% of')}{' '}
          <Select className="s-goal-input" aria-label={t('Income')} value={form.source} onChange={e => set({ source: e.target.value })}>
            <option value="all income">{t('all income')}</option>
            {incomeCategories.map(n => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
            {form.source !== 'all income' && !incomeCategories.includes(form.source) && <option value={form.source}>{form.source}</option>}
          </Select>
        </>
      );
      valid = form.percent > 0 && form.percent <= 100;
      break;
    case 'schedule':
      sentence = (
        <>
          {t('Cover the')}{' '}
          <Select className="s-goal-input" aria-label={t('Schedule')} value={form.name} onChange={e => set({ name: e.target.value })}>
            <option value="">{t('Pick a schedule')}</option>
            {[...new Set([...(schedules ?? []), ...(form.name ? [form.name] : [])])].map(n => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>{' '}
          {t('schedule')}
        </>
      );
      valid = !!form.name;
      break;
    case 'average':
      sentence = (
        <>
          {t('Budget the average of the last')}{' '}
          <Select className="s-goal-input" aria-label={t('Months')} value={String(form.months)} onChange={e => set({ months: +e.target.value })}>
            {[...new Set([3, 6, 12, form.months])].sort((a, b) => a - b).map(n => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>{' '}
          {t('months')}
        </>
      );
      break;
    case 'goal':
      sentence = (
        <>
          {t('Build up a balance of')} {amount(t('Amount'))}
        </>
      );
      valid = amountOk;
      break;
    case 'remainder':
      sentence = <>{t('Give it whatever is left after your other goals')}</>;
      break;
    case 'custom':
      sentence = (
        <Input
          className="s-goal-input s-goal-custom s-mono"
          aria-label={t('Goal line')}
          value={form.text}
          onChange={e => set({ text: e.target.value })}
        />
      );
      valid = /^#(template|goal)/.test(form.text.trim());
      break;
  }

  const line = formatGoalLine(form);
  const hasPriority = 'priority' in form;

  return (
    <div className="s-step-in s-goals-pad s-goal-editor">
      <button type="button" className="s-goal-kindchip" onClick={onChangeKind} disabled={form.kind === 'custom'}>
        <span>{kindTitle}</span>
        {form.kind !== 'custom' && <span className="t-volt">{t('Change')}</span>}
      </button>

      <div className="s-goal-sentence" data-testid="goal-sentence">
        {sentence}
      </div>

      {valid && form.kind !== 'custom' && <GoalFit fit={fit} form={form} editing={editing} />}

      {hasPriority &&
        (showOrder ? (
          <PriorityPicker priority={form.priority} used={usedPriorities} onChange={priority => set({ priority })} />
        ) : (
          <div className="s-goal-order">
            <span>{fillsAfter(fit, form.priority, t)}</span>
            <button type="button" className="s-link" onClick={() => setShowOrder(true)} data-testid="goal-order-change">
              {t('Change')}
            </button>
          </div>
        ))}

      <details className="s-goal-raw">
        <summary>{t('As Actual on a computer sees it')}</summary>
        <div className="s-goal-line">
          <code className="s-mono" data-testid="goal-line">
            {line}
          </code>
        </div>
      </details>

      {error && <p className="s-error">{error}</p>}

      <Button
        variant="primary"
        block
        busy={busy}
        disabled={!valid}
        onClick={async () => {
          setBusy(true);
          try {
            await onSave(form);
          } finally {
            setBusy(false);
          }
        }}
      >
        {editing ? t('Save goal') : t('Add goal')}
      </Button>
      {onDelete && (
        <Button
          variant="danger"
          block
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onDelete();
            } finally {
              setBusy(false);
            }
          }}
        >
          {t('Remove goal')}
        </Button>
      )}
    </div>
  );
}

type FitInfo = {
  month: string;
  budgetType: 'envelope' | 'tracking';
  categoryId: string;
  rows: GoalRow[];
  order: (categoryId: string) => number;
  limit: number | null;
  loading: boolean;
};

/** Moves every goal numbered `from` or higher one number down, to make room before them. */
async function bumpFrom(from: number, categories: Array<{ id: string; goal_def?: string | null }>) {
  const { setGoalPriorities } = await import('./movePriority');
  const changes: Array<{ categoryId: string; from: number; to: number }> = [];
  for (const c of categories) {
    if (!c.goal_def) continue;
    let templates: Array<{ priority?: number | null }> = [];
    try {
      templates = JSON.parse(c.goal_def);
    } catch {
      continue;
    }
    const numbers = new Set(templates.map(tpl => tpl.priority).filter((p): p is number => typeof p === 'number' && p >= from));
    for (const p of numbers) changes.push({ categoryId: c.id, from: p, to: p + 1 });
  }
  await setGoalPriorities(changes);
}

/** "Filled after Food and Restaurants": the goals that come before this one. */
function fillsAfter(fit: FitInfo, priority: number, t: TFunction) {
  const before = fillOrder(
    fit.rows.filter(r => r.categoryId !== fit.categoryId && (r.priority < priority || (r.priority === priority && fit.order(r.categoryId) < fit.order(fit.categoryId)))),
    fit.order,
  );
  const names = [...new Set(before.map(r => r.name))];
  if (names.length === 0) return priority === 0 ? t('Filled first, at the top') : t('Filled first');
  if (names.length <= 2) return t('Filled after {{names}}', { names: names.join(t(' and ')) });
  return t('Filled after {{names}} and {{count}} more', { names: names.slice(0, 2).join(', '), count: names.length - 2 });
}

/** What the goal asks for this month, by Actual's engine, and whether all goals then fit under the limit. */
function GoalFit({ fit, form, editing }: { fit: FitInfo; form: GoalForm; editing?: NoteGoal }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState<number | null>(null);
  // What's budgeted in the category and left to budget right now, so the fit says what today's money can do too.
  const [now, setNow] = useState<{ budgeted: number; available: number } | null>(null);
  useEffect(() => {
    let live = true;
    monthValues(fit.budgetType, fit.month)
      .then(v => live && setNow({ budgeted: v.get(`budget-${fit.categoryId}`) ?? 0, available: availableIn(v, fit.budgetType) }))
      .catch(() => live && setNow(null));
    return () => {
      live = false;
    };
  }, [fit.budgetType, fit.month, fit.categoryId]);
  const line = formatGoalLine(form);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const templates = await noteAsAutomations(line);
          const r = (await send('budget/dry-run-category-template', { month: fit.month, categoryId: fit.categoryId, templates })) as { perTemplate: number[] } | null;
          if (live) setAmount((r?.perTemplate ?? []).reduce((a, b) => a + b, 0));
        } catch {
          if (live) setAmount(null);
        }
      })();
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [line, fit.month, fit.categoryId]);

  if (amount == null || fit.loading || form.kind === 'goal' || form.kind === 'remainder') return null;
  // Everything else the goals ask for, leaving out the goal being changed.
  const editingPriority = editing && 'priority' in editing.form ? editing.form.priority : null;
  const others = fit.rows
    .filter(r => !(r.categoryId === fit.categoryId && (editingPriority == null ? false : r.priority === editingPriority)))
    .reduce((a, r) => a + r.amount, 0);
  const total = others + amount;
  const limit = fit.limit;
  const scale = Math.max(total, limit ?? 0, 1);
  const fits = Math.min(total, limit ?? total) / scale;
  const past = Math.max(0, total - (limit ?? total)) / scale;
  return (
    <div className="s-goal-fit" data-testid="goal-fit">
      <span>
        {t('This month it asks for')} <Money value={amount} />.
      </span>
      {limit != null && (
        <>
          <div className="s-goal-fit-top">
            <Label>{t('Your goals this month')}</Label>
            <span>
              <Money value={total} /> <span className="t-dim">{t('of')}</span> <Money value={limit} />
            </span>
          </div>
          <div className="s-plan-meter" role="img" aria-label={t('Goals and the limit')}>
            <div className="s-plan-meter-fill" style={{ width: `${fits * 100}%` }} />
            {past > 0 && <div className="s-plan-meter-past" style={{ left: `${fits * 100}%`, width: `${past * 100}%` }} />}
            {past > 0 && <div className="s-plan-meter-tick" style={{ left: `${fits * 100}%` }} />}
          </div>
          <span className={total > limit ? 't-flare' : 't-dim2'} data-testid="goal-fit-text">
            {total <= limit ? (
              <>
                {t('It fits your monthly limit, with')} <Money value={limit - total} /> {t('to spare.')}
              </>
            ) : (
              <>
                {t('That’s')} <Money value={total - limit} /> {t('past your limit, so the last goals in line get less.')}
              </>
            )}
          </span>
        </>
      )}
      {now && fit.budgetType === 'envelope' && amount > now.budgeted && (
        <span className={amount - now.budgeted > now.available ? 't-flare' : 't-dim2'} data-testid="goal-fit-now">
          {amount - now.budgeted > now.available ? (
            <>
              {t('To budget has')} <Money value={Math.max(0, now.available)} />{' '}
              {t('now, so this month it can only get that much unless you move money from another category.')}
            </>
          ) : (
            <>
              {t('To budget has')} <Money value={now.available} /> {t('now, enough to budget it this month.')}
            </>
          )}
        </span>
      )}
    </div>
  );
}
