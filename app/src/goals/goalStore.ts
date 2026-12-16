// Reading and writing a category's goal lines, wherever they are kept: as
// lines in its notes, or as automations from desktop Actual's goal editor
// (shown and saved as the same lines).
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { latestAutomationsNote, saveAutomations } from './automationGoals';

type WithSettings = { template_settings?: { source?: string } | string | null };

/** True when the category's goals are kept as automations instead of note lines. */
export function goalsFromAutomations(category: WithSettings | null | undefined): boolean {
  const raw = category?.template_settings;
  if (!raw) return false;
  if (typeof raw === 'string') {
    try {
      return (JSON.parse(raw) as { source?: string })?.source === 'ui';
    } catch {
      return false;
    }
  }
  return raw.source === 'ui';
}

/** The category's goal lines as stored right now, so a save starts from the latest. */
export async function latestGoalsNote(categoryId: string, fromAutomations: boolean): Promise<string> {
  if (fromAutomations) return latestAutomationsNote(categoryId);
  const { data } = (await aqlQuery(q('notes').filter({ id: categoryId }).select('note'))) as { data: Array<{ note: string | null }> };
  return data[0]?.note ?? '';
}

/** Saves the goal lines. Throws GoalLinesError when Actual can't read a line kept as an automation. */
export async function writeGoalsNote(categoryId: string, fromAutomations: boolean, note: string) {
  if (fromAutomations) {
    await saveAutomations(categoryId, note);
    return;
  }
  await send('notes-save', { id: categoryId, note });
  // Refresh what Actual has read from the notes, as desktop does before it fills.
  await send('budget/store-note-templates');
}
