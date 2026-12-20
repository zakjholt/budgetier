// Maps the app's budget actions (Actual's useBudgetActions payloads) to the
// engine handler and arguments they run, so they can be previewed first.
export type AppBudgetAction = {
  month: string;
  type: string;
  args?: Record<string, unknown>;
};

/** Engine actions that run for real and are logged, instead of previewed. */
export const RECORDED = new Set(['categories-sort', 'budget/cleanup-goal-template']);

export function engineCall({ month, type, args = {} }: AppBudgetAction): { name: string; args: Record<string, unknown> } | null {
  switch (type) {
    case 'budget-amount':
      return { name: 'budget/budget-amount', args: { month, category: args.category, amount: args.amount } };
    case 'copy-last':
      return { name: 'budget/copy-previous-month', args: { month } };
    case 'set-zero':
      return { name: 'budget/set-zero', args: { month } };
    case 'set-3-avg':
      return { name: 'budget/set-3month-avg', args: { month } };
    case 'set-6-avg':
      return { name: 'budget/set-6month-avg', args: { month } };
    case 'set-12-avg':
      return { name: 'budget/set-12month-avg', args: { month } };
    case 'apply-goal-template':
      return { name: 'budget/apply-goal-template', args: { month } };
    case 'overwrite-goal-template':
      return { name: 'budget/overwrite-goal-template', args: { month } };
    case 'apply-single-category-template':
      return { name: 'budget/apply-single-template', args: { month, category: args.category } };
    case 'apply-multiple-templates':
      return { name: 'budget/apply-multiple-templates', args: { month, categoryIds: args.categories } };
    case 'cleanup-goal-template':
      return { name: 'budget/cleanup-goal-template', args: { month } };
    case 'hold':
      return { name: 'budget/hold-for-next-month', args: { month, amount: args.amount } };
    case 'reset-hold':
      return { name: 'budget/reset-hold', args: { month } };
    case 'transfer-category':
      return {
        name: 'budget/transfer-category',
        args: { month, amount: args.amount, from: args.from, to: args.to, currencyCode: args.currencyCode },
      };
    case 'transfer-available':
      return { name: 'budget/transfer-available', args: { month, amount: args.amount, category: args.category } };
    case 'set-single-3-avg':
    case 'set-single-6-avg':
    case 'set-single-12-avg':
      return { name: 'budget/set-n-month-avg', args: { month, N: Number(type.split('-')[2]), category: args.category } };
    case 'copy-single-last':
      return { name: 'budget/copy-single-month', args: { month, category: args.category } };
    case 'set-group-3-avg':
    case 'set-group-6-avg':
    case 'set-group-12-avg':
      return { name: 'budget/set-group-n-month-avg', args: { month, N: Number(type.split('-')[2]), group: args.group } };
    case 'copy-group-last':
      return { name: 'budget/copy-group-previous-month', args: { month, group: args.group } };
    case 'copy-until-year-end':
      return { name: 'budget/copy-until-year-end', args: { month, category: args.category } };
    case 'copy-group-until-year-end':
      return { name: 'budget/copy-group-until-year-end', args: { month, group: args.group } };
    case 'sort-categories':
      return { name: 'categories-sort', args: { groupId: args.groupId, direction: args.direction } };
    default:
      return null;
  }
}
