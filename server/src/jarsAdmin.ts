/**
 * Creating, changing and deleting jars (categories) and groups, and reading
 * the spending history an agent needs. These functions expect to run inside
 * actual.ts's read()/write() queue; callers wrap them.
 */
import { api, loadLookup } from './actual.js';
import { describeTarget, readTarget, TargetError, validateTarget, writeTarget, type Target, type TargetInfo } from './targets.js';

export class AdminError extends Error {
  constructor(
    message: string,
    public code = 'bad_request',
  ) {
    super(message);
  }
}

type RawGroup = { id: string; name: string; is_income?: boolean; hidden?: boolean; categories?: RawCat[] };
type RawCat = { id: string; name: string; hidden?: boolean; group_id?: string; budgeted?: number; spent?: number; balance?: number };

const cleanName = (name: unknown, what: string) => {
  const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (!n) throw new AdminError(`${what} name is required`);
  if (n.length > 60) throw new AdminError(`${what} name is too long`);
  return n;
};

async function templateSources(): Promise<Map<string, string>> {
  try {
    const r = (await api.aqlQuery(api.q('categories').select(['id', 'template_settings']))) as {
      data: { id: string; template_settings?: { source?: string } | null }[];
    };
    return new Map(r.data.map((c) => [c.id, c.template_settings?.source ?? 'notes']));
  } catch {
    return new Map();
  }
}

export type JarAdminView = {
  id: string;
  name: string;
  groupId: string;
  hidden: boolean;
  target: TargetInfo;
  targetText: string;
  /** False when the jar's targets are managed in Actual's automations screen or are custom. */
  targetEditable: boolean;
  budgeted: number;
  spent: number;
  balance: number;
  /** What the target asks for this month, per Actual's own template engine. */
  targetThisMonth: number | null;
};

export async function overview(month: string) {
  const [groups, sources, monthData] = await Promise.all([
    api.getCategoryGroups() as Promise<RawGroup[]>,
    templateSources(),
    api.getBudgetMonth(month).catch(() => null),
  ]);
  const figures = new Map<string, RawCat>();
  for (const g of (monthData?.categoryGroups ?? []) as unknown as RawGroup[]) for (const c of g.categories ?? []) figures.set(c.id, c);

  const out = [];
  for (const g of groups.filter((x) => !x.is_income)) {
    const jars: JarAdminView[] = [];
    for (const c of g.categories ?? []) {
      const note = (await api.getNote(c.id))?.note ?? '';
      const target = readTarget(note);
      const source = sources.get(c.id) ?? 'notes';
      let targetThisMonth: number | null = null;
      if (target.kind !== 'none' && monthData) {
        targetThisMonth = await api.getCategoryTemplateAmount(month, c.id).catch(() => null);
      }
      const f = figures.get(c.id);
      jars.push({
        id: c.id,
        name: c.name,
        groupId: g.id,
        hidden: !!c.hidden,
        target: source === 'ui' ? { kind: 'custom', lines: ['Managed in Actual’s budget automations'] } : target,
        targetText: source === 'ui' ? 'Set in Actual' : describeTarget(target),
        targetEditable: source !== 'ui' && target.kind !== 'custom',
        budgeted: f?.budgeted ?? 0,
        spent: f?.spent ?? 0,
        balance: f?.balance ?? 0,
        targetThisMonth,
      });
    }
    out.push({ id: g.id, name: g.name, hidden: !!g.hidden, jars });
  }
  return out;
}

async function expenseGroups(): Promise<RawGroup[]> {
  return ((await api.getCategoryGroups()) as RawGroup[]).filter((g) => !g.is_income);
}

async function assertNameFree(name: string, exceptId?: string) {
  const lookup = await loadLookup();
  const clash = [...lookup.categories.values()].find((c) => c.name.toLowerCase() === name.toLowerCase() && c.id !== exceptId);
  if (clash) throw new AdminError(`There is already a jar called ${clash.name}`, 'name_taken');
}

async function jarOrThrow(id: string) {
  const lookup = await loadLookup();
  const c = lookup.categories.get(id);
  if (!c || c.is_income) throw new AdminError('No such jar', 'not_found');
  return c;
}

async function groupOrThrow(id: string) {
  const g = (await expenseGroups()).find((x) => x.id === id);
  if (!g) throw new AdminError('No such group', 'not_found');
  return g;
}

async function setTargetNote(id: string, target: Target | null) {
  const sources = await templateSources();
  if (sources.get(id) === 'ui') throw new AdminError('This jar’s targets are managed in Actual’s budget automations. Change it there.', 'target_in_actual');
  const note = (await api.getNote(id))?.note ?? '';
  try {
    await api.updateNote(id, writeTarget(note, target));
  } catch (e) {
    if (e instanceof TargetError) throw new AdminError(e.message, 'custom_template');
    throw e;
  }
}

// ---------- Groups ----------

export async function createGroup(name: unknown) {
  const n = cleanName(name, 'Group');
  if ((await expenseGroups()).some((g) => g.name.toLowerCase() === n.toLowerCase())) throw new AdminError(`There is already a group called ${n}`, 'name_taken');
  return api.createCategoryGroup({ name: n } as never);
}

export async function updateGroup(id: string, fields: { name?: unknown; hidden?: unknown }) {
  await groupOrThrow(id);
  const patch: { name?: string; hidden?: boolean } = {};
  if (fields.name !== undefined) {
    patch.name = cleanName(fields.name, 'Group');
    if ((await expenseGroups()).some((g) => g.id !== id && g.name.toLowerCase() === patch.name!.toLowerCase())) {
      throw new AdminError(`There is already a group called ${patch.name}`, 'name_taken');
    }
  }
  if (fields.hidden !== undefined) patch.hidden = !!fields.hidden;
  await api.updateCategoryGroup(id, patch as never);
}

/** Deleting a group with jars in it needs a jar (outside the group) to receive their purchases and money. */
export async function deleteGroup(id: string, moveTo?: string | null) {
  const g = await groupOrThrow(id);
  const inside = (g.categories ?? []).map((c) => c.id);
  if (inside.length > 0) {
    if (!moveTo) throw new AdminError('Choose a jar to move this group’s purchases and money to', 'move_to_required');
    if (inside.includes(moveTo)) throw new AdminError('Move them to a jar outside this group', 'bad_move_to');
    await jarOrThrow(moveTo);
    // Delete jars one by one so each moves its purchases and money.
    for (const c of inside) await api.deleteCategory(c, moveTo);
  }
  await api.deleteCategoryGroup(id);
}

// ---------- Jars ----------

export async function createJar(input: { name: unknown; groupId: string; target?: unknown }) {
  const name = cleanName(input.name, 'Jar');
  await groupOrThrow(input.groupId);
  await assertNameFree(name);
  const target = input.target ? validateOrAdminError(input.target) : null;
  const id = await api.createCategory({ name, group_id: input.groupId } as never);
  if (target) await setTargetNote(id, target);
  return id;
}

function validateOrAdminError(t: unknown) {
  try {
    return validateTarget(t);
  } catch (e) {
    throw new AdminError((e as Error).message, 'bad_target');
  }
}

export async function updateJar(id: string, fields: { name?: unknown; groupId?: unknown; hidden?: unknown; target?: unknown }) {
  await jarOrThrow(id);
  const patch: { name?: string; group_id?: string; hidden?: boolean } = {};
  if (fields.name !== undefined) {
    patch.name = cleanName(fields.name, 'Jar');
    await assertNameFree(patch.name, id);
  }
  if (fields.groupId !== undefined) {
    await groupOrThrow(String(fields.groupId));
    patch.group_id = String(fields.groupId);
  }
  if (fields.hidden !== undefined) patch.hidden = !!fields.hidden;
  const target = fields.target === undefined ? undefined : fields.target === null ? null : validateOrAdminError(fields.target);
  if (Object.keys(patch).length) await api.updateCategory(id, patch as never);
  if (target !== undefined) await setTargetNote(id, target);
}

/** Deleting a jar moves its purchases and its money into another jar. */
export async function deleteJar(id: string, moveTo: string | null | undefined) {
  await jarOrThrow(id);
  if (!moveTo) throw new AdminError('Choose a jar to move its purchases and money to', 'move_to_required');
  if (moveTo === id) throw new AdminError('Choose a different jar', 'bad_move_to');
  await jarOrThrow(moveTo);
  await api.deleteCategory(id, moveTo);
}

/** How much a jar holds and how many purchases are filed in it (for the delete warning). */
export async function jarUsage(id: string, month: string) {
  await jarOrThrow(id);
  const { data } = (await api.aqlQuery(
    api.q('transactions').filter({ category: id }).calculate({ $count: '$id' }) as never,
  )) as { data: number };
  const m = await api.getBudgetMonth(month).catch(() => null);
  const cat = ((m?.categoryGroups ?? []) as unknown as RawGroup[]).flatMap((g) => g.categories ?? []).find((c) => c.id === id);
  return { purchases: data ?? 0, balance: cat?.balance ?? 0 };
}

// ---------- Spending history ----------

const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1 + by, 1)).toISOString().slice(0, 7);
};
const lastDay = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`;
};

/**
 * Spending per jar per month (positive cents), plus the payees behind it.
 * Split purchases count toward each jar they were split into.
 */
export async function spending(opts: { endMonth: string; months: number; categoryId?: string; topPayees?: number }) {
  const months = Array.from({ length: opts.months }, (_, i) => shiftMonth(opts.endMonth, i - opts.months + 1));
  const start = `${months[0]}-01`;
  const end = lastDay(months[months.length - 1]);
  const lookup = await loadLookup();
  const filters: object[] = [{ date: { $gte: start } }, { date: { $lte: end } }];
  if (opts.categoryId) filters.push({ category: opts.categoryId });
  const { data } = (await api.aqlQuery(
    api
      .q('transactions')
      .filter({ $and: filters })
      .select(['date', 'amount', 'category', 'payee', 'is_parent'])
      .options({ splits: 'inline' }),
  )) as { data: { date: string; amount: number; category: string | null; payee: string | null; is_parent?: boolean }[] };

  type Acc = { byMonth: Map<string, number>; payees: Map<string, { total: number; count: number }> };
  const byCat = new Map<string, Acc>();
  for (const t of data) {
    if (t.is_parent || !t.category) continue;
    const cat = lookup.categories.get(t.category);
    if (!cat || cat.is_income) continue;
    const acc = byCat.get(t.category) ?? { byMonth: new Map(), payees: new Map() };
    const m = t.date.slice(0, 7);
    acc.byMonth.set(m, (acc.byMonth.get(m) ?? 0) - t.amount);
    const payee = (t.payee && lookup.payees.get(t.payee)?.name) || 'Unknown';
    const p = acc.payees.get(payee) ?? { total: 0, count: 0 };
    p.total -= t.amount;
    p.count += 1;
    acc.payees.set(payee, p);
    byCat.set(t.category, acc);
  }
  return {
    months,
    jars: [...byCat.entries()].map(([id, acc]) => {
      const perMonth = months.map((m) => acc.byMonth.get(m) ?? 0);
      return {
        id,
        name: lookup.categories.get(id)!.name,
        perMonth,
        average: Math.round(perMonth.reduce((a, b) => a + b, 0) / months.length),
        topPayees: [...acc.payees.entries()]
          .sort((a, b) => b[1].total - a[1].total)
          .slice(0, opts.topPayees ?? 5)
          .map(([name, p]) => ({ name, total: p.total, count: p.count })),
      };
    }),
  };
}
