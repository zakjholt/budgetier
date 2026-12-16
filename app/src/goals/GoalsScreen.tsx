// A category's goals, kept as #template and #goal lines in its notes, the way
// desktop Actual reads them. "Add a goal" asks what the money is for, then
// shows a sentence to fill in. Saving changes only the one line it is about.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useNotes } from '@actual-app/web/src/hooks/useNotes';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { haptic } from '../ui/haptics';
import {
  GoalLinesError,
  automationsAsNote,
  latestAutomationsNote,
  removeAutomationLine,
  saveAutomations,
} from './automationGoals';
import { Icon, type IconName } from '../ui/icons';
import { Banner, Button, Empty, Header, Input, Label, Screen, Select, cx } from '../ui/kit';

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
  const [mode, setMode] = useState<Mode>({ step: 'list' });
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

  async function write(next: string | null) {
    if (!category) return;
    if (next == null) {
      setError(t('These notes changed while you were editing. Open the goal again to see the latest.'));
      return;
    }
    setError(null);
    if (fromAutomations) {
      try {
        await saveAutomations(category.id, next);
      } catch (e) {
        if (!(e instanceof GoalLinesError)) throw e;
        setError(t("Actual can't use this goal: {{lines}}", { lines: e.lines.join(', ') }));
        return;
      }
    } else {
      await send('notes-save', { id: category.id, note: next });
      // Refresh what Actual has read from the notes, as desktop does before it fills.
      await send('budget/store-note-templates');
    }
    await checkProblems(category);
    haptic('confirm');
    setMode({ step: 'list' });
  }

  async function latestNote() {
    if (fromAutomations) return latestAutomationsNote(id);
    const { data } = (await aqlQuery(q('notes').filter({ id }).select('note'))) as { data: Array<{ note: string | null }> };
    return data[0]?.note ?? '';
  }

  async function save(form: GoalForm, editing?: NoteGoal) {
    const line = formatGoalLine(form);
    const current = await latestNote();
    await write(editing ? replaceGoalLine(current, editing.index, editing.line, line) : addGoalLine(current, line));
  }

  async function remove(editing: NoteGoal) {
    const current = await latestNote();
    await write((fromAutomations ? removeAutomationLine : removeGoalLine)(current, editing.index, editing.line));
  }

  const back = () => (mode.step === 'list' ? navigate(-1) : setMode(mode.step === 'edit' && !mode.editing ? { step: 'pick' } : { step: 'list' }));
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
            {KINDS.map(k => {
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
                      form: mode.editing ? carry(mode.editing.form, k.kind) : blank(k.kind, 0),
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
          onSave={form => save(form, mode.editing)}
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
          ? t('Top goals fill first, even past your goal limit, then lower numbers before higher ones. Your goals use {{list}}. Goals that share a number fill in category order.', {
              list: numberList(used),
            })
          : t('Top goals fill first, even past your goal limit, then lower numbers before higher ones.')}
      </span>
    </div>
  );
}

function AmountInput({ value, onChange, label }: { value: number; onChange: (v: number | null) => void; label: string }) {
  const [text, setText] = useState(value > 0 ? formatAmount(value) : '');
  return (
    <Input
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
}: {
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

      {hasPriority && <PriorityPicker priority={form.priority} used={usedPriorities} onChange={priority => set({ priority })} />}

      <div className="s-goal-line">
        <Label>{t('Saved in the notes as')}</Label>
        <code className="s-mono" data-testid="goal-line">
          {line}
        </code>
      </div>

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
