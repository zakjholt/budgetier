// Moves a category's goals from one priority to another, wherever they are
// kept: as #template lines in its notes, or as automations set up in
// desktop Actual's goal editor.
import { q } from '@actual-app/core/shared/query';
import type { Template } from '@actual-app/core/types/models/templates';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

const LINE = /^(\s*)#template(?:-(\d+))?(?=\s)/i;

/** Rewrites the #template lines at one priority to another. "remainder" lines have no priority and stay as they are. */
export function moveNotePriority(note: string, from: number, to: number): string {
  return note
    .split('\n')
    .map(line => {
      const m = LINE.exec(line);
      if (!m) return line;
      const rest = line.slice(m[0].length);
      if (/^\s*remainder\b/i.test(rest)) return line;
      if (Number(m[2] ?? 0) !== from) return line;
      return `${m[1]}#template${to > 0 ? `-${to}` : ''}${rest}`;
    })
    .join('\n');
}

/** Sets the priority on the templates at one priority. Templates with no priority of their own (a cap, a remainder, a long-term goal) stay as they are. */
export function moveTemplatePriority(templates: Template[], from: number, to: number): Template[] {
  return templates.map(t => {
    if (t.directive !== 'template' || !('priority' in t) || t.type === 'limit' || t.type === 'remainder') return t;
    const p = Number(t.priority ?? 0) || 0;
    return p === from ? ({ ...t, priority: to } as Template) : t;
  });
}

export async function moveGoalPriority(categoryId: string, from: number, to: number) {
  if (from === to) return;
  const { send } = await import('@actual-app/core/platform/client/connection');
  const { data } = await aqlQuery(q('categories').filter({ id: categoryId }).select(['id', 'goal_def', 'template_settings']));
  const category = (data as { id: string; goal_def?: string | null; template_settings?: { source?: string } | string | null }[])[0];
  if (!category) return;
  const settings = typeof category.template_settings === 'string' ? safeJson(category.template_settings) : category.template_settings;

  if (settings?.source === 'ui') {
    const templates = (safeJson(category.goal_def) as Template[] | null) ?? [];
    await send('budget/set-category-automations', {
      categoriesWithTemplates: [{ id: categoryId, templates: moveTemplatePriority(templates, from, to) }],
      settings: settings as { source: 'ui' },
    });
    return;
  }

  const notes = await aqlQuery(q('notes').filter({ id: categoryId }).select(['note']));
  const note = (notes.data as { note: string | null }[])[0]?.note ?? '';
  const next = moveNotePriority(note, from, to);
  if (next === note) return;
  await send('notes-save', { id: categoryId, note: next });
  await send('budget/store-note-templates');
}

function safeJson(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
