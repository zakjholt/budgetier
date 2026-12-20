// The Review screen's previews: what each ticked budget change does with the
// ticked changes before it already made, so the numbers add up to what
// applying them all gives. A change that isn't ticked shows what it would do
// on top of the ticked ones before it.
import { formatMoney, type BudgetType, type MonthValues, type Proposal } from './tools';

export function combinedDetails(
  proposals: readonly Proposal[],
  chosen: ReadonlySet<string>,
  values: ReadonlyMap<string, MonthValues>,
  budgetType: BudgetType,
  name: (id: string) => string,
): Map<string, string> {
  const out = new Map<string, string>();
  // Running numbers per month: budget-<id>, leftover-<id> and to-budget.
  const running = new Map<string, Map<string, number>>();
  const month = (m: string) => {
    let state = running.get(m);
    if (!state) {
      const base = values.get(m);
      if (!base) return null;
      state = new Map(base);
      running.set(m, state);
    }
    return state;
  };
  const get = (s: Map<string, number>, key: string) => s.get(key) ?? 0;
  // Budgeting more in a category takes it from To budget (envelope budgets).
  const budget = (s: Map<string, number>, id: string, delta: number) => {
    s.set(`budget-${id}`, get(s, `budget-${id}`) + delta);
    s.set(`leftover-${id}`, get(s, `leftover-${id}`) + delta);
    if (budgetType === 'envelope') s.set('to-budget', get(s, 'to-budget') - delta);
  };
  const balanceKey = (id: string) => (id === 'to-budget' ? 'to-budget' : `leftover-${id}`);

  for (const p of proposals) {
    if (p.kind !== 'set-budget' && p.kind !== 'move') continue;
    const s = month(p.month);
    if (!s) continue;
    const apply = chosen.has(p.id);
    if (p.kind === 'set-budget') {
      const before = get(s, `budget-${p.categoryId}`);
      out.set(p.id, `${formatMoney(before)} → ${formatMoney(p.amount)}`);
      if (apply) budget(s, p.categoryId, p.amount - before);
    } else {
      const from = get(s, balanceKey(p.from));
      const to = get(s, balanceKey(p.to));
      out.set(
        p.id,
        `${name(p.from)} ${formatMoney(from)} → ${formatMoney(from - p.amount)} · ${name(p.to)} ${formatMoney(to)} → ${formatMoney(to + p.amount)}`,
      );
      if (apply) {
        // A move is two budget changes; To budget itself has no budget cell.
        if (p.from !== 'to-budget') budget(s, p.from, -p.amount);
        if (p.to !== 'to-budget') budget(s, p.to, p.amount);
      }
    }
  }
  return out;
}
