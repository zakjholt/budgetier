// The goal that sets money aside for a bill: Actual's "schedule" goal on the
// bill's category ("#template-N schedule Car insurance"), which puts enough in
// each month to have the bill's amount there by its date. Written through
// goalStore, the one place that reads and writes goals.
import { send } from '@actual-app/core/platform/client/connection';

import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { addGoalLine, formatGoalLine, noteGoals, removeGoalLine } from '../../goals/goalLines';
import { goalsFromAutomations, latestGoalsNote, writeGoalsNote } from '../../goals/goalStore';
import { setGoalPriorities, type PriorityChange } from '../../goals/movePriority';

type CategoryLike = { id: string; template_settings?: unknown };

type WithGoals = { id: string; goal_def?: string | null };

/**
 * Where a new bill goal goes in the fill order, the same way the goals editor
 * places a new goal: before the trailing top-ups ("up to" and refill goals),
 * which then move one number down, or after the last goal when there are none.
 * Read from each category's goal_def, so goals kept as automations count too.
 */
export function billGoalPlace(categories: readonly WithGoals[]): { priority: number; bump: number | null } {
  const refillOnly = new Map<number, boolean>();
  for (const c of categories) {
    if (!c.goal_def) continue;
    try {
      for (const tpl of JSON.parse(c.goal_def) as Array<{ priority?: number | null; type?: string; directive?: string; monthly?: number | null }>) {
        if (tpl.directive !== 'template' || typeof tpl.priority !== 'number' || tpl.priority <= 0) continue;
        const refill = tpl.type === 'refill' || (tpl.type === 'simple' && tpl.monthly == null) || tpl.type === 'limit';
        refillOnly.set(tpl.priority, (refillOnly.get(tpl.priority) ?? true) && refill);
      }
    } catch {
      // A goal Actual couldn't read has no number to go by.
    }
  }
  const numbers = [...refillOnly.keys()].sort((a, b) => a - b);
  let at = numbers.length;
  while (at > 0 && refillOnly.get(numbers[at - 1])) at--;
  const last = numbers.length ? numbers[numbers.length - 1] : 0;
  return at < numbers.length ? { priority: numbers[at], bump: numbers[at] } : { priority: last + 1, bump: null };
}

/** Moves every goal numbered `from` or higher one number down, to make room before them. */
async function bumpFrom(from: number, categories: readonly WithGoals[]) {
  const changes: PriorityChange[] = [];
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
  if (changes.length) await setGoalPriorities(changes);
}

/** Turns on Actual's goals switch (Zak said Budgetier may), so a bill goal is used once it's saved. */
export function useTurnGoalsOn() {
  const [flag, setFlag] = useSyncedPref('flags.goalTemplatesEnabled' as never) as unknown as [string | boolean | undefined, (v: string) => void];
  return () => {
    if (String(flag) !== 'true') setFlag('true');
  };
}

/** Whether the category already has a goal for the bill called `name`. */
export async function hasBillGoal(category: CategoryLike, name: string): Promise<boolean> {
  const note = await latestGoalsNote(category.id, goalsFromAutomations(category as never));
  return noteGoals(note).some(g => g.form.kind === 'schedule' && g.form.name === name);
}

/** Adds or takes away the bill's goal. A bill with no name gets `fallbackName`, since the goal finds the bill by name. */
export async function setBillGoal(
  category: CategoryLike,
  bill: { id: string; name: string | null },
  fallbackName: string,
  on: boolean,
  all: readonly WithGoals[],
): Promise<string> {
  let name = bill.name;
  if (!name) {
    name = fallbackName;
    await send('schedule/update', { schedule: { id: bill.id, name } });
  }
  const fromAutomations = goalsFromAutomations(category as never);
  const note = await latestGoalsNote(category.id, fromAutomations);
  const existing = noteGoals(note).find(g => g.form.kind === 'schedule' && g.form.name === name);
  let next: string | null = note;
  if (on && !existing) {
    const place = billGoalPlace(all);
    if (place.bump != null) await bumpFrom(place.bump, all);
    const fresh = await latestGoalsNote(category.id, fromAutomations);
    next = addGoalLine(fresh, formatGoalLine({ kind: 'schedule', name, priority: place.priority }));
    if (next === fresh) next = note;
  }
  if (!on && existing) next = removeGoalLine(note, existing.index, existing.line);
  if (next == null) throw new Error('The category’s goals changed while saving. Try again.');
  if (next !== note) await writeGoalsNote(category.id, fromAutomations, next);
  return name;
}
