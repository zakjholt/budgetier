// Budgetier's own fill from goals. Actual's engine still works out what each
// goal asks for (useGoalPlan's rows); this decides how much of it goes in.
// Goals fill in Actual's order (Top, then 1, 2, 3…, category order within a
// number) until the monthly limit or To budget runs out, whichever is first.
// Unlike Actual's own fill, Top goals and leftover goals count against the
// limit too, so the room kept for surprises stays in To budget.
// Amounts are in cents.
import { fillOrder, type GoalRow } from './goalLimit';

export type FillMode =
  /** Only categories with nothing budgeted yet, like Actual's "Fill from goals". */
  | 'empty'
  /** Every goal category, replacing what's budgeted, like "Refill everything from goals". */
  | 'all';

export type Remainder = { categoryId: string; weight: number };

export type FillInput = {
  rows: GoalRow[];
  order: (categoryId: string) => number;
  /** The monthly goal limit, or null when there is none (no income yet, none set). */
  limit: number | null;
  /** Money to budget right now (To budget, or the tracking budget's equivalent). */
  available: number;
  /** What each category has budgeted this month now. */
  budgeted: (categoryId: string) => number;
  mode: FillMode;
  /** Categories whose goal is "whatever is left over", with their weights. */
  remainders?: Remainder[];
  /** Decimal places are hidden, so amounts go in as whole units. */
  whole?: boolean;
  /** Fill only these categories (a group); the others keep what they have. */
  only?: Set<string>;
};

export type FillResult = {
  /** The new budgeted amount for each category the fill touches. */
  amounts: Map<string, number>;
  /** What each category's goals ask for this month, for the categories it touches. */
  asks: Map<string, number>;
  /** What the fill can give out: the limit's room or the money there is, whichever is less. */
  pool: number;
  /** What it gives out. */
  total: number;
  /** What the goals it fills ask for in all (remainders not counted). */
  asked: number;
  /** Why it stopped short, when it did. */
  stoppedBy: 'limit' | 'money' | null;
};

const floorWhole = (n: number) => Math.floor(n / 100) * 100;

/** The money a fill can take from: To budget, or the tracking budget's saved total, as Actual's fill uses. */
export function availableIn(values: Map<string, number>, budgetType: 'envelope' | 'tracking') {
  return budgetType === 'tracking' ? (values.get('total-saved') ?? 0) : (values.get('to-budget') ?? 0);
}

export function planFill({ rows, order, limit, available, budgeted, mode, remainders = [], whole = false, only }: FillInput): FillResult {
  const goalCats = new Set([...rows.map(r => r.categoryId), ...remainders.map(r => r.categoryId)]);
  const targets = new Set([...goalCats].filter(id => (!only || only.has(id)) && (mode === 'all' || budgeted(id) === 0)));
  let kept = 0;
  let released = 0;
  for (const id of goalCats) {
    if (targets.has(id)) released += budgeted(id);
    else kept += budgeted(id);
  }
  // Replacing an amount frees it to be given out again.
  const money = Math.max(0, available + released);
  const room = limit == null ? Infinity : Math.max(0, limit - kept);
  const pool = Math.min(money, room);

  const amounts = new Map<string, number>();
  const asks = new Map<string, number>();
  for (const id of targets) amounts.set(id, 0);
  let left = pool;
  let asked = 0;
  for (const r of fillOrder(rows.filter(r => targets.has(r.categoryId)), order)) {
    asked += r.amount;
    asks.set(r.categoryId, (asks.get(r.categoryId) ?? 0) + r.amount);
    let give = Math.min(r.amount, left);
    if (whole && give < r.amount) give = floorWhole(give);
    amounts.set(r.categoryId, (amounts.get(r.categoryId) ?? 0) + give);
    left -= give;
  }

  // Leftover goals share what's still under the limit, by weight.
  const rest = remainders.filter(r => targets.has(r.categoryId) && r.weight > 0);
  if (left > 0 && rest.length) {
    const weights = rest.reduce((a, r) => a + r.weight, 0);
    let share = left;
    rest.forEach((r, i) => {
      let give = i === rest.length - 1 ? share : Math.floor((left * r.weight) / weights);
      if (whole) give = floorWhole(give);
      amounts.set(r.categoryId, (amounts.get(r.categoryId) ?? 0) + give);
      share -= give;
    });
    left = share;
  }

  const total = pool - left;
  const short = asked > pool;
  return {
    amounts,
    asks,
    pool,
    total,
    asked,
    stoppedBy: !short ? null : room <= money ? 'limit' : 'money',
  };
}

/**
 * Where one category stands if the month were filled in goal order from
 * scratch: what its goals ask for and what the limit and To budget leave it.
 */
export function placement(input: Omit<FillInput, 'mode'>, categoryId: string) {
  const all = planFill({ ...input, mode: 'all' });
  const sorted = fillOrder(input.rows, input.order);
  const index = sorted.findIndex(r => r.categoryId === categoryId);
  return {
    asks: all.asks.get(categoryId) ?? 0,
    gets: all.amounts.get(categoryId) ?? 0,
    /** The goals filled before this one, in order. */
    before: index < 0 ? [] : [...new Set(sorted.slice(0, index).map(r => r.categoryId))].filter(id => id !== categoryId),
    /** What every goal asks for in all, and what the fill can give. */
    asked: all.asked,
    pool: all.pool,
    stoppedBy: all.stoppedBy,
  };
}
