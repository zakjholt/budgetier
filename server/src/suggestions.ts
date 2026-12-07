/**
 * Changes an agent proposes to jars and groups. Nothing touches Actual until a
 * person accepts; proposals are checked when they arrive and again on accept.
 */
import { getTransaction, loadLookup, read, write, api } from './actual.js';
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
  | { kind: 'delete_group'; groupId: string; moveToCategoryId?: string }
  | {
      kind: 'categorize';
      transactionId: string;
      categoryId: string;
      /** Category when suggested; if someone files it differently first, the suggestion goes stale. */
      fromCategoryId: string | null;
      payeeName: string;
      amount: number;
      date: string;
    };

export type SuggestionRow = {
  id: string;
  kind: string;
  payload_json: string;
  reason: string;
  summary: string;
  status: 'open' | 'accepted' | 'dismissed' | 'failed';
  source: string;
  result_json: string | null;
  batch_id: string | null;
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
    case 'categorize': {
      const t = await getTransaction(s.transactionId);
      if (!t) throw new AdminError('No such purchase', 'not_found');
      if (t.is_parent) throw new AdminError('That purchase is split; categorize its lines in the app', 'is_split');
      if (t.transfer_id) throw new AdminError('That is a transfer between accounts', 'is_transfer');
      const c = lookup.categories.get(s.categoryId);
      if (!c) throw new AdminError(`No jar with id ${s.categoryId}`, 'not_found');
      if (c.is_income && t.amount < 0) throw new AdminError(`${c.name} is an income category`, 'bad_category');
      if ((t.category ?? null) !== s.fromCategoryId) throw new AdminError('Someone already filed this purchase', 'stale');
      if (t.category === s.categoryId) throw new AdminError(`Already in ${c.name}`, 'no_change');
      return { summary: `${s.payeeName || 'Purchase'} ${t.amount < 0 ? '−' : '+'}$${(Math.abs(t.amount) / 100).toFixed(2)} → ${c.name}` };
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
    case 'categorize':
      await api.updateTransaction(s.transactionId, { category: s.categoryId });
      return { transactionId: s.transactionId, categoryId: s.categoryId };
  }
}

export type CategorizeItem = { transactionId: string; categoryId?: string; categoryName?: string; reason?: string };

/**
 * Many "file this purchase in that jar" suggestions at once. Each is checked on
 * its own; problems are reported per purchase instead of failing the batch. A
 * newer suggestion for the same purchase replaces an older open one.
 */
export async function addCategorizeBatch(db: DB, items: CategorizeItem[], reason: string, source = 'agent') {
  if (!reason?.trim()) throw new AdminError('a reason is required, in plain words a person can check');
  if (!Array.isArray(items) || items.length === 0) throw new AdminError('no purchases given');
  if (items.length > 200) throw new AdminError('at most 200 purchases per batch');
  const batchId = randomId(8);
  const added: { transaction_id: string; suggestion_id: string; summary: string }[] = [];
  const skipped: { transaction_id: string; why: string }[] = [];
  const lookup = await read(() => loadLookup());
  const byName = new Map([...lookup.categories.values()].map((c) => [c.name.trim().toLowerCase(), c.id]));
  const seen = new Set<string>();
  for (const item of items) {
    const tid = item?.transactionId;
    if (!tid) {
      skipped.push({ transaction_id: '', why: 'missing transaction_id' });
      continue;
    }
    if (seen.has(tid)) {
      skipped.push({ transaction_id: tid, why: 'listed twice in this batch' });
      continue;
    }
    seen.add(tid);
    const categoryId = item.categoryId ?? (item.categoryName ? byName.get(item.categoryName.trim().toLowerCase()) : undefined);
    if (!categoryId) {
      skipped.push({ transaction_id: tid, why: item.categoryName ? `no jar called ${item.categoryName}` : 'missing category' });
      continue;
    }
    try {
      const { summary, payload } = await read(async () => {
        const t = await getTransaction(tid);
        if (!t) throw new AdminError('No such purchase', 'not_found');
        const payee = (t.payee && lookup.payees.get(t.payee)?.name) || t.imported_payee || '';
        const p: Suggestion = {
          kind: 'categorize',
          transactionId: tid,
          categoryId,
          fromCategoryId: t.category ?? null,
          payeeName: payee,
          amount: t.amount,
          date: t.date,
        };
        return { summary: (await check(p)).summary, payload: p };
      });
      // Replace an older open suggestion for the same purchase.
      db.prepare(`UPDATE suggestions SET status = 'dismissed', decided_at = datetime('now'), decided_by = 'replaced' WHERE status = 'open' AND kind = 'categorize' AND json_extract(payload_json, '$.transactionId') = ?`).run(tid);
      const id = randomId(10);
      db.prepare(`INSERT INTO suggestions (id, kind, payload_json, reason, summary, source, batch_id) VALUES (?, 'categorize', ?, ?, ?, ?, ?)`).run(
        id,
        JSON.stringify(payload),
        (item.reason?.trim() || reason.trim()).slice(0, 1000),
        summary,
        source,
        batchId,
      );
      added.push({ transaction_id: tid, suggestion_id: id, summary });
    } catch (e) {
      if (e instanceof AdminError) skipped.push({ transaction_id: tid, why: e.message });
      else throw e;
    }
  }
  if (added.length) {
    // One overall reason for the batch, shown with the group in the app.
    db.prepare(`UPDATE suggestions SET result_json = ? WHERE batch_id = ? AND result_json IS NULL`).run(JSON.stringify({ batchReason: reason.trim() }), batchId);
  }
  return { batchId, added, skipped };
}

/** Open "file this purchase" suggestions, by transaction. */
export function categorizeSuggestionsByTxn(db: DB) {
  const rows = db
    .prepare(`SELECT id, payload_json, reason FROM suggestions WHERE status = 'open' AND kind = 'categorize'`)
    .all() as { id: string; payload_json: string; reason: string }[];
  const out = new Map<string, { suggestionId: string; categoryId: string; reason: string }>();
  for (const r of rows) {
    const p = JSON.parse(r.payload_json) as { transactionId: string; categoryId: string };
    out.set(p.transactionId, { suggestionId: r.id, categoryId: p.categoryId, reason: r.reason });
  }
  return out;
}

/** Accepts several suggestions; one failing (e.g. stale) doesn't stop the rest. */
export async function acceptMany(db: DB, ids: string[], by: string) {
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const id of ids) {
    try {
      await acceptSuggestion(db, id, by);
      results.push({ id, ok: true });
    } catch (e) {
      if (!(e instanceof AdminError)) throw e;
      results.push({ id, ok: false, error: e.message });
    }
  }
  return results;
}

/** Accepts a suggestion, optionally with a person's edits (e.g. a different target amount). */
export async function acceptSuggestion(db: DB, id: string, by: string, override?: Partial<Suggestion>) {
  const row = db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id) as SuggestionRow | undefined;
  if (!row) throw new AdminError('No such suggestion', 'not_found');
  if (row.status !== 'open') throw new AdminError('Already decided', 'already_decided');
  const s = { ...(JSON.parse(row.payload_json) as Suggestion), ...(override ?? {}), kind: row.kind } as Suggestion;
  let result: unknown;
  try {
    result = await write(async () => {
      await check(s); // the budget may have changed since it was suggested
      return apply(s);
    });
  } catch (e) {
    // A purchase someone already filed can't be filed by this suggestion any more.
    if (e instanceof AdminError && (e.code === 'stale' || e.code === 'no_change')) {
      db.prepare(`UPDATE suggestions SET status = 'failed', result_json = ?, decided_at = datetime('now'), decided_by = ? WHERE id = ?`).run(
        JSON.stringify({ error: e.message }),
        by,
        id,
      );
    }
    throw e;
  }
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
        batchId: r.batch_id,
        batchReason: r.result_json && r.status === 'open' ? ((JSON.parse(r.result_json) as { batchReason?: string }).batchReason ?? null) : null,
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

