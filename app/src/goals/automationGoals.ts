// Goals kept as budget automations (desktop Actual's goal editor) instead of
// #template lines in notes. The goal screen edits them the same way: they are
// shown as goal lines, and saved back as automations, so desktop Actual keeps
// using its own editor for them.
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';
import { normalizeTemplates } from '@actual-app/core/shared/templates';
import type { Template } from '@actual-app/core/types/models/templates';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

// The same grammar Actual reads note goals with.
import { parse } from '#goal-template-grammar';

type Named = { id: string; name: string };

function parseDefs(raw: string | null | undefined): Template[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as Template[]) : [];
  } catch {
    return [];
  }
}

export async function incomeCategories(): Promise<Named[]> {
  const { data } = await aqlQuery(q('categories').filter({ is_income: true, tombstone: false }).select(['id', 'name']));
  return data as Named[];
}

async function schedules(): Promise<Named[]> {
  const { data } = await aqlQuery(q('schedules').filter({ tombstone: false }).select(['id', 'name']));
  return (data as Array<{ id: string; name: string | null }>).map(s => ({ id: s.id, name: s.name ?? '' }));
}

/** A category's automations as goal lines, the way desktop Actual writes them when they go back to notes. */
export async function automationsAsNote(goalDef: string | null | undefined, incomeList?: Named[]): Promise<string> {
  const income = incomeList ?? (await incomeCategories());
  // Automations name an income category by id; lines name it as people do.
  const templates = parseDefs(goalDef).map(t =>
    t.type === 'percentage' ? { ...t, category: income.find(c => c.id === t.category)?.name ?? t.category } : t,
  );
  if (!templates.length) return '';
  return ((await send('budget/render-note-templates' as never, mergeBuildUp(templates) as never)) as unknown as string) ?? '';
}

/**
 * Actual keeps "#template-4 500 up to 35000 hold" as two automations: a
 * monthly amount and a balance cap. Shown apart they read as two goals, and
 * the cap alone renders as "#template 0 up to 35000". When a category has
 * just one plain monthly amount beside its cap (and no refill), they are
 * shown as the one line Actual reads them from; saving splits them again.
 */
export function mergeBuildUp(templates: Template[]): Template[] {
  if (templates.some(t => t.type === 'refill')) return templates;
  const limits = templates.filter(t => t.type === 'limit');
  const monthly = templates.filter(
    t => t.type === 'periodic' && !t.starting && !t.limit && t.period.period === 'month' && t.period.amount === 1,
  );
  if (limits.length !== 1 || monthly.length !== 1) return templates;
  const limit = limits[0] as Extract<Template, { type: 'limit' }>;
  const periodic = monthly[0] as Extract<Template, { type: 'periodic' }>;
  if (limit.period !== 'monthly') return templates;
  const description = [limit.description, periodic.description].filter(Boolean).join('\n');
  const merged = {
    type: 'simple',
    monthly: periodic.amount,
    limit: { amount: limit.amount, hold: limit.hold, period: 'monthly', start: null },
    priority: periodic.priority,
    directive: 'template',
    ...(description ? { description } : {}),
  } as unknown as Template;
  return templates.flatMap(t => (t === limit ? [] : t === periodic ? [merged] : [t]));
}

/** Reads goal lines back into automations. Throws with the lines Actual can't use. */
export async function noteAsAutomations(note: string): Promise<Template[]> {
  const parsed: Template[] = [];
  const bad: string[] = [];
  let description: string[] = [];
  for (const line of note.split('\n')) {
    const at = line.indexOf('#');
    const directive = at >= 0 ? line.slice(at).trim() : '';
    if (!directive.startsWith('#template') && !directive.toLowerCase().startsWith('#goal')) {
      if (line.trim() === '') description = [];
      else description.push(line.trimEnd());
      continue;
    }
    try {
      const t = parse(directive) as Template;
      parsed.push(description.length ? { ...t, description: description.join('\n') } : t);
    } catch {
      bad.push(directive);
    }
    description = [];
  }
  const { templates, unresolved } = normalizeTemplates(parsed, { schedules: await schedules(), incomeCategories: await incomeCategories() });
  if (bad.length || unresolved.length) {
    throw new GoalLinesError([...bad, ...unresolved.map(t => ('name' in t ? String(t.name) : t.type))]);
  }
  return templates;
}

export class GoalLinesError extends Error {
  constructor(public lines: string[]) {
    super(`Actual can't use: ${lines.join(', ')}`);
  }
}

export async function saveAutomations(categoryId: string, note: string) {
  const templates = await noteAsAutomations(note);
  await send('budget/set-category-automations' as never, {
    categoriesWithTemplates: [{ id: categoryId, templates }],
    settings: { source: 'ui' },
  } as never);
}

/** The latest goal_def for one category, read fresh so a save starts from what is stored now. */
export async function latestAutomationsNote(categoryId: string): Promise<string> {
  const { data } = await aqlQuery(q('categories').filter({ id: categoryId }).select(['goal_def']));
  return automationsAsNote((data as Array<{ goal_def: string | null }>)[0]?.goal_def);
}

/**
 * Removes one goal line and the description lines written just above it, so
 * the description doesn't move onto the next goal. Returns null when the line
 * has changed since it was read.
 */
export function removeAutomationLine(note: string, index: number, expected: string): string | null {
  const lines = note.split('\n');
  if (lines[index] !== expected) return null;
  let start = index;
  while (start > 0 && lines[start - 1].trim() !== '' && !lines[start - 1].trimStart().startsWith('#')) start--;
  lines.splice(start, index - start + 1);
  return lines.join('\n');
}
