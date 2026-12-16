// Sets the priority numbers on goals, wherever they are kept: as #template
// lines in a category's notes, or as automations set up in desktop Actual's
// goal editor. Every priority in one category changes at once, so swapping
// two of its numbers never folds one goal into the other.
import { q } from '@actual-app/core/shared/query';
import type { Template } from '@actual-app/core/types/models/templates';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

const LINE = /^(\s*)#template(?:-(\d+))?(?=\s)/i;

/** A goal's priority before and after: `from` and `to` are #template numbers, 0 for none. */
export type PriorityChange = { categoryId: string; from: number; to: number };

/** Rewrites the #template lines at one priority to another. "remainder" lines have no priority and stay as they are. */
export function moveNotePriority(note: string, from: number, to: number): string {
  return renumberNote(note, new Map([[from, to]]));
}

/** Rewrites the priority of each #template line whose number is in `map`, all at once. */
export function renumberNote(note: string, map: Map<number, number>): string {
  return note
    .split('\n')
    .map(line => {
      const m = LINE.exec(line);
      if (!m) return line;
      const rest = line.slice(m[0].length);
      if (/^\s*remainder\b/i.test(rest)) return line;
      const to = map.get(Number(m[2] ?? 0));
      if (to == null) return line;
      return `${m[1]}#template${to > 0 ? `-${to}` : ''}${rest}`;
    })
    .join('\n');
}

/** Sets the priority on the templates at one priority. Templates with no priority of their own (a cap, a remainder, a long-term goal) stay as they are. */
export function moveTemplatePriority(templates: Template[], from: number, to: number): Template[] {
  return renumberTemplates(templates, new Map([[from, to]]));
}

/** Sets the priority of each template whose number is in `map`, all at once. */
export function renumberTemplates(templates: Template[], map: Map<number, number>): Template[] {
  return templates.map(t => {
    if (t.directive !== 'template' || !('priority' in t) || t.type === 'limit' || t.type === 'remainder') return t;
    const to = map.get(Number(t.priority ?? 0) || 0);
    return to == null ? t : ({ ...t, priority: to } as Template);
  });
}

export async function moveGoalPriority(categoryId: string, from: number, to: number) {
  await setGoalPriorities([{ categoryId, from, to }]);
}

/** Writes new priority numbers for any number of goals, then has Actual read the notes once. */
export async function setGoalPriorities(changes: PriorityChange[]) {
  const byCategory = new Map<string, Map<number, number>>();
  for (const c of changes) {
    if (c.from === c.to) continue;
    const map = byCategory.get(c.categoryId) ?? new Map<number, number>();
    map.set(c.from, c.to);
    byCategory.set(c.categoryId, map);
  }
  if (!byCategory.size) return;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const ids = [...byCategory.keys()];
  const { data } = await aqlQuery(q('categories').filter({ id: { $oneof: ids } }).select(['id', 'goal_def', 'template_settings']));
  const categories = data as { id: string; goal_def?: string | null; template_settings?: { source?: string } | string | null }[];
  const fromNotes: string[] = [];
  const automations: Array<{ id: string; templates: Template[] }> = [];
  for (const category of categories) {
    const map = byCategory.get(category.id)!;
    const settings = typeof category.template_settings === 'string' ? safeJson(category.template_settings) : category.template_settings;
    if (settings?.source === 'ui') {
      const templates = (safeJson(category.goal_def) as Template[] | null) ?? [];
      automations.push({ id: category.id, templates: renumberTemplates(templates, map) });
    } else {
      fromNotes.push(category.id);
    }
  }

  if (automations.length) {
    await send('budget/set-category-automations', { categoriesWithTemplates: automations, settings: { source: 'ui' } });
  }
  if (!fromNotes.length) return;
  const notes = await aqlQuery(q('notes').filter({ id: { $oneof: fromNotes } }).select(['id', 'note']));
  const byId = new Map((notes.data as { id: string; note: string | null }[]).map(n => [n.id, n.note ?? '']));
  let changed = false;
  for (const id of fromNotes) {
    const note = byId.get(id) ?? '';
    const next = renumberNote(note, byCategory.get(id)!);
    if (next === note) continue;
    await send('notes-save', { id, note: next });
    changed = true;
  }
  if (changed) await send('budget/store-note-templates');
}

function safeJson(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
