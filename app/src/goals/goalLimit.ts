// The monthly goal limit: how much a normal month's income can give to goals,
// and which goals a normal month reaches when Actual fills them in its own
// order. Amounts are in cents, the way Actual keeps them.

import type { NoteGoal } from './goalLines';

export type IncomeMethod = 'median6' | 'avg12' | 'low3';

export type LimitSettings = {
  /** How a normal month's income is worked out. */
  method: IncomeMethod;
  /** Percent of a normal month kept out of goals, for surprises. */
  room: number;
  /** A limit typed by hand, in cents. Null means it follows income. */
  fixed: number | null;
};

export const LIMIT_PREF = 'budgetier.goalLimit';
export const DEFAULT_LIMIT: LimitSettings = { method: 'median6', room: 10, fixed: null };
export const ROOM_OPTIONS = [0, 5, 10, 15, 20];
const METHODS: IncomeMethod[] = ['median6', 'avg12', 'low3'];

export function parseLimitSettings(raw: string | null | undefined): LimitSettings {
  if (!raw) return DEFAULT_LIMIT;
  try {
    const v = JSON.parse(raw) as Partial<LimitSettings>;
    return {
      method: METHODS.includes(v.method as IncomeMethod) ? (v.method as IncomeMethod) : DEFAULT_LIMIT.method,
      room: typeof v.room === 'number' && v.room >= 0 && v.room < 100 ? v.room : DEFAULT_LIMIT.room,
      fixed: typeof v.fixed === 'number' && Number.isFinite(v.fixed) && v.fixed >= 0 ? Math.round(v.fixed) : null,
    };
  } catch {
    return DEFAULT_LIMIT;
  }
}

export function formatLimitSettings(s: LimitSettings): string {
  return JSON.stringify(s);
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const k = s.length >> 1;
  return s.length % 2 ? s[k] : Math.round((s[k - 1] + s[k]) / 2);
}

export type NormalIncome = {
  /** A normal month's income, or null when there is no full month to go on. */
  normal: number | null;
  /** Which months it was worked out from, in the order given. */
  used: boolean[];
  /** Months left out as unusual, such as a bonus. */
  outliers: boolean[];
};

/**
 * A normal month's income from full months of income, oldest first.
 * - median6: the middle of the last 6 months, so one odd month barely moves it.
 * - avg12: the average of the last 12, leaving out months more than a quarter
 *   above the usual (a bonus or a refund).
 * - low3: the lowest of the last 3, the safest when income moves around.
 */
export function normalIncome(incomes: number[], method: IncomeMethod): NormalIncome {
  const n = incomes.length;
  const used = incomes.map(() => false);
  const outliers = incomes.map(() => false);
  if (n === 0) return { normal: null, used, outliers };
  const last = (k: number) => Math.max(0, n - k);
  let normal: number;
  if (method === 'median6') {
    for (let i = last(6); i < n; i++) used[i] = true;
    normal = median(incomes.slice(last(6)));
  } else if (method === 'low3') {
    for (let i = last(3); i < n; i++) used[i] = true;
    normal = Math.min(...incomes.slice(last(3)));
  } else {
    const from = last(12);
    const usual = median(incomes.slice(from));
    const kept: number[] = [];
    for (let i = from; i < n; i++) {
      if (usual > 0 && incomes[i] > usual * 1.25) outliers[i] = true;
      else {
        used[i] = true;
        kept.push(incomes[i]);
      }
    }
    normal = Math.round(kept.reduce((a, b) => a + b, 0) / kept.length);
  }
  return { normal: Math.max(0, normal), used, outliers };
}

/** The suggested limit: a normal month less the room kept for surprises, rounded to 10 whole units. */
export function suggestedLimit(normal: number, room: number): number {
  return Math.round((normal * (100 - room)) / 100 / 1000) * 1000;
}

export type GoalRow = {
  /** Unique per row: a category can have goals at more than one priority. */
  key: string;
  categoryId: string;
  name: string;
  /** 0 is the top priority (a #template line with no number): Actual fills it first and never stops it at the limit. */
  priority: number;
  /** What the goals at this priority ask for this month, in cents. */
  amount: number;
  /** Plain sentences for the goals behind this row. */
  detail: string;
  /** Every goal behind this row tops the balance up to a cap. */
  refill?: boolean;
  /** The goal lines behind this row, as stored, so one can be changed in place. */
  goals?: NoteGoal[];
};

export type WaterRow = GoalRow & {
  /** The running total once this row is filled. */
  running: number;
  /** What a normal month gives this row. */
  got: number;
  state: 'in' | 'partial' | 'out';
};

export type Waterline = {
  rows: WaterRow[];
  total: number;
  /** How far the goals go past the limit, 0 when they fit. */
  over: number;
  /** Rows that a normal month leaves short. */
  short: number;
  /** The index of the first row the line passes through or sits above. -1 when everything fits. */
  lineAt: number;
};

/**
 * Orders goals the way Actual fills them (lowest priority number first, then
 * category order) and works out where a month of `limit` runs out. Goals with
 * no priority are filled even past the limit, as Actual does.
 */
export function waterline(rows: GoalRow[], limit: number, order: (categoryId: string) => number): Waterline {
  const sorted = fillOrder(rows, order);
  let running = 0;
  let lineAt = -1;
  const out: WaterRow[] = sorted.map((r, i) => {
    const before = running;
    running += r.amount;
    let got = r.amount;
    let state: WaterRow['state'] = 'in';
    if (r.priority > 0 && running > limit) {
      got = Math.max(0, Math.min(r.amount, limit - before));
      state = got > 0 ? 'partial' : 'out';
      if (lineAt < 0) lineAt = i;
    }
    return { ...r, running, got, state };
  });
  return {
    rows: out,
    total: running,
    over: Math.max(0, running - limit),
    short: out.filter(r => r.state !== 'in').length,
    lineAt,
  };
}

/** The order Actual fills goals in: lowest priority number first, then category order. */
export function fillOrder<T extends GoalRow>(rows: T[], order: (categoryId: string) => number): T[] {
  return [...rows].sort((a, b) => a.priority - b.priority || order(a.categoryId) - order(b.categoryId));
}

/**
 * Splits off the refills that Actual fills last. It fills them only after
 * every other goal, with whatever is left, so they don't count against the
 * limit: they show what a normal month leaves them instead.
 */
export function splitPlan(rows: GoalRow[], order: (categoryId: string) => number = () => 0): { main: GoalRow[]; leftover: GoalRow[] } {
  const sorted = fillOrder(rows, order);
  let at = sorted.length;
  while (at > 0 && sorted[at - 1].priority > 0 && sorted[at - 1].refill) at--;
  if (at === sorted.length) return { main: rows, leftover: [] };
  const leftover = new Set(sorted.slice(at));
  return { main: rows.filter(r => !leftover.has(r)), leftover: sorted.slice(at) };
}

/** Shares what is left over the refills in the order Actual fills them. */
export function fillFromLeft(rows: GoalRow[], left: number, order: (categoryId: string) => number): WaterRow[] {
  let remaining = Math.max(0, left);
  let running = 0;
  return fillOrder(rows, order).map(r => {
    const got = Math.min(r.amount, remaining);
    remaining -= got;
    running += got;
    return { ...r, got, running, state: got >= r.amount ? 'in' : got > 0 ? 'partial' : 'out' };
  });
}

/**
 * New priority numbers after a goal is dragged. `ordered` is every goal in the
 * order Actual fills them. The goal goes to the top (no number, filled even
 * past the limit) or just before `beforeKey` (null for the end). Every goal
 * with a number then gets its own, 1 upward, in the new order. Goals that
 * shared a number were filled in category order, which this order keeps, so
 * nothing changes for them except the number.
 */
export function priorityChanges(
  ordered: GoalRow[],
  movedKey: string,
  to: { top: true } | { top: false; beforeKey: string | null },
): Array<{ categoryId: string; from: number; to: number }> {
  const moved = ordered.find(r => r.key === movedKey);
  // Moving a top goal around the top changes nothing: they are all filled.
  if (!moved || (to.top && moved.priority === 0)) return [];
  const next = new Map<GoalRow, number>();
  const numbered = ordered.filter(r => r.priority > 0 && r !== moved);
  if (to.top) {
    next.set(moved, 0);
  } else {
    const { beforeKey } = to as { beforeKey: string | null };
    const at = beforeKey == null ? -1 : numbered.findIndex(r => r.key === beforeKey);
    numbered.splice(at < 0 ? numbered.length : at, 0, moved);
  }
  numbered.forEach((r, i) => next.set(r, i + 1));
  return [...next]
    .filter(([r, p]) => r.priority !== p)
    .map(([r, p]) => ({ categoryId: r.categoryId, from: r.priority, to: p }));
}
