/**
 * Changes an agent proposes to jars and groups. Nothing touches Actual until a
 * person accepts; proposals are checked when they arrive and again on accept.
 */
import { loadLookup, read, write, api } from './actual.js';
import { randomId } from './crypto.js';
import type { DB } from './db.js';
import { AdminError, createGroup, createJar, deleteGroup, deleteJar, updateGroup, updateJar } from './jarsAdmin.js';
import { describeTarget, readTarget, validateTarget, type Target } from './targets.js';

export type Suggestion =
  | { kind: 'set_target'; categoryId: string; target: Target | null }
  | { kind: 'create_jar'; name: string; groupId?: string; newGroupName?: string; target?: Target | null }
  | { kind: 'rename_jar'; categoryId: string; name: string }
  | { kind: 'move_jar'; categoryId: string; groupId: string }
  | { kind: 'hide_jar'; categoryId: string; hidden: boolean }
  | { kind: 'delete_jar'; categoryId: string; moveToCategoryId: string }
  | { kind: 'create_group'; name: string }
  | { kind: 'rename_group'; groupId: string; name: string }
  | { kind: 'delete_group'; groupId: string; moveToCategoryId?: string };

export type SuggestionRow = {
  id: string;
  kind: string;
  payload_json: string;
  reason: string;
  summary: string;
  status: 'open' | 'accepted' | 'dismissed' | 'failed';
  source: string;
  result_json: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
};

/** Checks a proposal against the budget as it is now and returns a one-line summary. */
async function check(s: Suggestion): Promise<{ summary: string; current?: string }> {
  const lookup = await loadLookup();
  const groups = ((await api.getCategoryGroups()) as { id: string; name: string; is_income?: boolean }[]).filter(
    (g) => !g.is_income,
  );
  const jar = (id: string) => {
    const c = lookup.categories.get(id);
    if (!c || c.is_income) throw new AdminError(`No jar with id ${id}`, 'not_found');
    return c;
  };
  const group = (id: string) => {
    const g = groups.find((x) => x.id === id);
    if (!g) throw new AdminError(`No group with id ${id}`, 'not_found');
    return g;
  };
  const nameFree = (name: string, except?: string) => {
    if ([...lookup.categories.values()].some((c) => c.name.toLowerCase() === name.trim().toLowerCase() && c.id !== except)) {
      throw new AdminError(`There is already a jar called ${name}`, 'name_taken');
    }
  };
  switch (s.kind) {
    case 'set_target': {
      const c = jar(s.categoryId);
      const t = s.target ? validateTarget(s.target) : null;
      const current = describeTarget(readTarget((await api.getNote(c.id))?.note));
      return { summary: `${c.name}: ${t ? describeTarget(t) : 'no target'}`, current };
    }
    case 'create_jar': {
      if (!s.name?.trim()) throw new AdminError('name is required');
      nameFree(s.name);
      if (s.groupId) group(s.groupId);
      else if (!s.newGroupName?.trim()) throw new AdminError('give group_id or new_group_name');
      if (s.target) validateTarget(s.target);
      const where = s.groupId ? group(s.groupId).name : `new group ${s.newGroupName!.trim()}`;
      return { summary: `New jar ${s.name.trim()} in ${where}${s.target ? `, ${describeTarget(validateTarget(s.target))}` : ''}` };
    }
    case 'rename_jar': {
      const c = jar(s.categoryId);
      if (!s.name?.trim()) throw new AdminError('name is required');
      nameFree(s.name, c.id);
      return { summary: `Rename ${c.name} to ${s.name.trim()}` };
    }
    case 'move_jar':
      return { summary: `Move ${jar(s.categoryId).name} to ${group(s.groupId).name}` };
    case 'hide_jar':
      return { summary: `${s.hidden ? 'Hide' : 'Show'} ${jar(s.categoryId).name}` };
    case 'delete_jar': {
      const c = jar(s.categoryId);
      const to = jar(s.moveToCategoryId);
      if (c.id === to.id) throw new AdminError('move_to must be a different jar');
      return { summary: `Delete ${c.name}, moving its purchases and money to ${to.name}` };
    }
    case 'create_group':
      if (!s.name?.trim()) throw new AdminError('name is required');
      if (groups.some((g) => g.name.toLowerCase() === s.name.trim().toLowerCase())) throw new AdminError(`There is already a group called ${s.name}`, 'name_taken');
      return { summary: `New group ${s.name.trim()}` };
    case 'rename_group':
      if (!s.name?.trim()) throw new AdminError('name is required');
      return { summary: `Rename group ${group(s.groupId).name} to ${s.name.trim()}` };
    case 'delete_group': {
      const g = group(s.groupId);
      const to = s.moveToCategoryId ? jar(s.moveToCategoryId) : null;
      return { summary: `Delete group ${g.name}${to ? `, moving its jars’ purchases and money to ${to.name}` : ''}` };
    }
    default:
      throw new AdminError('unknown suggestion kind');
  }
}

export async function addSuggestion(db: DB, s: Suggestion, reason: string, source = 'agent') {
  if (!reason?.trim()) throw new AdminError('a reason is required, in plain words a person can check');
  const { summary } = await read(() => check(s));
  // Same change already waiting? Return it instead of piling up duplicates.
  const dupe = db
    .prepare(`SELECT * FROM suggestions WHERE status = 'open' AND kind = ? AND payload_json = ?`)
    .get(s.kind, JSON.stringify(s)) as SuggestionRow | undefined;
  if (dupe) return { row: dupe, duplicate: true };
  const id = randomId(10);
  db.prepare(`INSERT INTO suggestions (id, kind, payload_json, reason, summary, source) VALUES (?, ?, ?, ?, ?, ?)`).run(
    id,
    s.kind,
    JSON.stringify(s),
    reason.trim().slice(0, 1000),
    summary,
    source,
  );
  return { row: db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id) as SuggestionRow, duplicate: false };
}

async function apply(s: Suggestion): Promise<unknown> {
  switch (s.kind) {
    case 'set_target':
      return updateJar(s.categoryId, { target: s.target });
    case 'create_jar': {
      const groupId = s.groupId ?? (await createGroup(s.newGroupName));
      return { categoryId: await createJar({ name: s.name, groupId, target: s.target ?? undefined }), groupId };
    }
    case 'rename_jar':
      return updateJar(s.categoryId, { name: s.name });
    case 'move_jar':
      return updateJar(s.categoryId, { groupId: s.groupId });
    case 'hide_jar':
      return updateJar(s.categoryId, { hidden: s.hidden });
    case 'delete_jar':
      return deleteJar(s.categoryId, s.moveToCategoryId);
    case 'create_group':
      return { groupId: await createGroup(s.name) };
    case 'rename_group':
      return updateGroup(s.groupId, { name: s.name });
    case 'delete_group':
      return deleteGroup(s.groupId, s.moveToCategoryId);
  }
}

/** Accepts a suggestion, optionally with a person's edits (e.g. a different target amount). */
export async function acceptSuggestion(db: DB, id: string, by: string, override?: Partial<Suggestion>) {
  const row = db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id) as SuggestionRow | undefined;
  if (!row) throw new AdminError('No such suggestion', 'not_found');
  if (row.status !== 'open') throw new AdminError('Already decided', 'already_decided');
  const s = { ...(JSON.parse(row.payload_json) as Suggestion), ...(override ?? {}), kind: row.kind } as Suggestion;
  const result = await write(async () => {
    await check(s); // the budget may have changed since it was suggested
    return apply(s);
  });
  db.prepare(
    `UPDATE suggestions SET status = 'accepted', payload_json = ?, result_json = ?, decided_at = datetime('now'), decided_by = ? WHERE id = ?`,
  ).run(JSON.stringify(s), JSON.stringify(result ?? null), by, id);
  return result;
}

export function dismissSuggestion(db: DB, id: string, by: string) {
  const r = db
    .prepare(`UPDATE suggestions SET status = 'dismissed', decided_at = datetime('now'), decided_by = ? WHERE id = ? AND status = 'open'`)
    .run(by, id);
  if (r.changes === 0) throw new AdminError('No open suggestion with that id', 'not_found');
}

/** Suggestions with names filled in for display. */
export async function listSuggestions(db: DB, status?: string, limit = 50) {
  const rows = (
    status
      ? db.prepare('SELECT * FROM suggestions WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, limit)
      : db.prepare('SELECT * FROM suggestions ORDER BY created_at DESC LIMIT ?').all(limit)
  ) as SuggestionRow[];
  const lookup = await read(() => loadLookup());
  return Promise.all(
    rows.map(async (r) => {
      const payload = JSON.parse(r.payload_json) as Suggestion;
      let current: string | undefined;
      if (r.status === 'open' && payload.kind === 'set_target') {
        current = await read(async () => describeTarget(readTarget((await api.getNote(payload.categoryId))?.note))).catch(() => undefined);
      }
      const jarName = 'categoryId' in payload ? lookup.categories.get(payload.categoryId)?.name : undefined;
      return {
        id: r.id,
        kind: r.kind,
        payload,
        reason: r.reason,
        summary: r.summary,
        status: r.status,
        source: r.source,
        createdAt: r.created_at,
        decidedAt: r.decided_at,
        decidedBy: r.decided_by,
        jarName,
        currentTarget: current,
        proposedTarget: payload.kind === 'set_target' ? (payload.target ? describeTarget(payload.target) : 'No target') : payload.kind === 'create_jar' && payload.target ? describeTarget(payload.target) : undefined,
      };
    }),
  );
}

