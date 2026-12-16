// Changing a goal's amount from the goals screen, without the full editor.
// Only a row backed by one goal line with one amount to change gets the
// quick edit; anything else (two goals at one priority, a percent, a
// schedule, an average, a line this app can't read) opens the full editor.
import { formatGoalLine, noteGoals, replaceGoalLine, type GoalForm, type NoteGoal } from './goalLines';

/** The kinds of goal whose amount can be changed on its own. */
export type QuickForm = Extract<GoalForm, { kind: 'monthly' | 'by' | 'upTo' | 'build' }>;

const QUICK = new Set<GoalForm['kind']>(['monthly', 'by', 'upTo', 'build']);

const TEMPLATE_NUMBER = /^#template(?:-(\d+))?(?=\s|$)/i;

/** The priority a goal line is filled at, or null for a line with none (#goal, remainder). */
export function linePriority(goal: NoteGoal): number | null {
  const { form } = goal;
  if (form.kind === 'goal' || form.kind === 'remainder') return null;
  if ('priority' in form) return form.priority;
  // A line this app can't read still has its #template number.
  const text = goal.line.substring(goal.line.indexOf('#')).trim();
  if (/^#template(?:-\d+)?\s+remainder\b/i.test(text)) return null;
  const m = TEMPLATE_NUMBER.exec(text);
  return m ? (m[1] ? Number(m[1]) : 0) : null;
}

/** The goal lines that make up one row of the goals screen: one category, one priority. */
export function goalsAtPriority(note: string, priority: number): NoteGoal[] {
  return noteGoals(note).filter(g => linePriority(g) === priority);
}

/** The one goal line whose amount can be changed in place, or null when the row needs the full editor. */
export function quickGoal(goals: NoteGoal[]): (NoteGoal & { form: QuickForm }) | null {
  if (goals.length !== 1) return null;
  const [goal] = goals;
  return QUICK.has(goal.form.kind) ? (goal as NoteGoal & { form: QuickForm }) : null;
}

/** The same goal with a new amount. A build-up keeps its target; the amount is what goes in each month. */
export function withAmount(form: QuickForm, amount: number): QuickForm {
  return { ...form, amount };
}

/**
 * The note with the goal's amount changed, written in Actual's own template
 * language. Null when the line changed since it was read, so a stale edit
 * never lands.
 */
export function noteWithAmount(note: string, goal: NoteGoal & { form: QuickForm }, amount: number): string | null {
  return replaceGoalLine(note, goal.index, goal.line, formatGoalLine(withAmount(goal.form, amount)));
}
