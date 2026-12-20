// Get started: the next-step card's guide for a new budget. Three steps,
// worked out from the budget itself: add the account you spend from, give
// its money a job, and log a first spend. Each phone remembers only where
// the guide is (in a budget that had accounts before it ever showed, it
// never starts), so nothing new is saved in the budget file.

export type StartPhase = 'none' | 'active' | 'skip-job' | 'done';
export type StartStep = 'account' | 'job' | 'spend' | 'finished';

const key = (budgetId: string) => `budgetier.getStarted.${budgetId}`;

export function readPhase(budgetId: string | undefined): StartPhase {
  if (!budgetId) return 'none';
  try {
    const v = localStorage.getItem(key(budgetId));
    return v === 'active' || v === 'skip-job' || v === 'done' ? v : 'none';
  } catch {
    return 'none';
  }
}

export function writePhase(budgetId: string | undefined, phase: StartPhase) {
  if (!budgetId) return;
  try {
    localStorage.setItem(key(budgetId), phase);
  } catch {
    // Private mode or full storage: the guide just starts over next time.
  }
}

/** Which Get started step shows, or null when the usual steps take over. */
export function startStep({
  phase,
  budgetType,
  onBudgetAccounts,
  toBudget,
  budgeted,
  spends,
}: {
  phase: StartPhase;
  budgetType: 'envelope' | 'tracking';
  onBudgetAccounts: number;
  toBudget: number;
  budgeted: number;
  /** Transactions in on-budget accounts, starting balances left out. */
  spends: number;
}): StartStep | null {
  if (phase === 'done') return null;
  // A budget with no account has nothing else to do first, whatever its age.
  if (onBudgetAccounts === 0) return 'account';
  if (phase === 'none') return null;
  if (phase === 'active' && budgetType === 'envelope' && budgeted === 0 && toBudget > 0) return 'job';
  if (spends === 0) return 'spend';
  return 'finished';
}

/** How many of the three steps are done, for "Get started · 2 of 3". */
export function stepNumber(step: StartStep): number {
  return { account: 1, job: 2, spend: 3, finished: 3 }[step];
}
