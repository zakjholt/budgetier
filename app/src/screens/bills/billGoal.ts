// The goal that sets money aside for a bill: Actual's "schedule" goal on the
// bill's category ("#template-N schedule Car insurance"), which puts enough in
// each month to have the bill's amount there by its date. Written through
// goalStore, the one place that reads and writes goals.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { addGoalLine, formatGoalLine, goalPriority, noteGoals, removeGoalLine } from '../../goals/goalLines';
import { goalsFromAutomations, latestGoalsNote, writeGoalsNote } from '../../goals/goalStore';

type CategoryLike = { id: string; template_settings?: unknown };

/** The next free goal number across all categories, so a new bill goal fills after the others. */
export async function nextGoalNumber(): Promise<number> {
  const { data } = (await aqlQuery(q('notes').filter({ note: { $like: '%#template%' } }).select(['note']))) as { data: Array<{ note: string | null }> };
  let max = 0;
  for (const row of data) for (const g of noteGoals(row.note ?? '')) max = Math.max(max, goalPriority(g.form) ?? 0);
  return max + 1;
}

/** Whether the category already has a goal for the bill called `name`. */
export async function hasBillGoal(category: CategoryLike, name: string): Promise<boolean> {
  const note = await latestGoalsNote(category.id, goalsFromAutomations(category as never));
  return noteGoals(note).some(g => g.form.kind === 'schedule' && g.form.name === name);
}

/** Adds or takes away the bill's goal. A bill with no name gets `fallbackName`, since the goal finds the bill by name. */
export async function setBillGoal(category: CategoryLike, bill: { id: string; name: string | null }, fallbackName: string, on: boolean): Promise<string> {
  let name = bill.name;
  if (!name) {
    name = fallbackName;
    await send('schedule/update', { schedule: { id: bill.id, name } });
  }
  const fromAutomations = goalsFromAutomations(category as never);
  const note = await latestGoalsNote(category.id, fromAutomations);
  const existing = noteGoals(note).find(g => g.form.kind === 'schedule' && g.form.name === name);
  let next: string | null = note;
  if (on && !existing) next = addGoalLine(note, formatGoalLine({ kind: 'schedule', name, priority: await nextGoalNumber() }));
  if (!on && existing) next = removeGoalLine(note, existing.index, existing.line);
  if (next == null) throw new Error('The category’s goals changed while saving. Try again.');
  if (next !== note) await writeGoalsNote(category.id, fromAutomations, next);
  return name;
}
