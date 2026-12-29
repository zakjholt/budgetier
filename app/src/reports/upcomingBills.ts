// Bills (Actual schedules) still to come in a month, for the expected part
// of the Reports tab's Money in and out card. Dates come from Actual's own
// schedule code, the same way Actual previews upcoming transactions.
import * as monthUtils from '@actual-app/core/shared/months';
import { extractScheduleConds, getOccurrencesBetween, getScheduledAmount, scheduleIsRecurring } from '@actual-app/core/shared/schedules';

import type { Upcoming } from './monthReport';

export type UpcomingInput = {
  completed?: boolean;
  next_date: string | null;
  _conditions: unknown;
  _amount: unknown;
  /** From Actual's schedule statuses: 'paid' means the next date already has its payment. */
  status?: string;
};

/**
 * A bill's dates in `month` (`all`), and those still to be paid (`left`): its
 * next date and the ones after it, less the next date when that one is paid.
 */
export function billDates(bill: UpcomingInput, month: string): { all: string[]; left: string[] } {
  if (bill.completed || !bill.next_date || bill.status === 'completed') return { all: [], left: [] };
  const start = monthUtils.firstDayOfMonth(month);
  const end = monthUtils.lastDayOfMonth(month);
  const { date } = extractScheduleConds(bill._conditions as never);
  const recurring = !!date && scheduleIsRecurring(date);
  const after = monthUtils.addDays(end, 1);
  const dates = [bill.next_date];
  if (recurring) {
    for (const d of getOccurrencesBetween(date, bill.next_date, after)) if (!dates.includes(d)) dates.push(d);
  }
  const inMonth = (list: string[]) => list.filter(d => d >= start && d <= end);
  const left = inMonth(bill.status === 'paid' ? dates.slice(1) : dates);
  // Dates already behind it this month count too, so a paycheck paid on the 15th still says income comes from bills.
  const all = inMonth(recurring ? [...new Set([...getOccurrencesBetween(date, start, after), ...dates])].sort() : dates);
  return { all, left };
}

/**
 * Money bills still bring in or take out in `month`. Bills that pay money in
 * count as income, and once one falls in the month (paid or not), expected
 * income comes from bills rather than from a usual month.
 */
export function upcomingInMonth(bills: readonly UpcomingInput[], month: string): Upcoming {
  const out: Upcoming = { incomeBills: false, income: 0, spending: 0 };
  for (const bill of bills) {
    const amount = getScheduledAmount(bill._amount as never);
    if (!amount) continue;
    const { all, left } = billDates(bill, month);
    if (amount > 0 && all.length > 0) out.incomeBills = true;
    const total = Math.abs(amount) * left.length;
    if (amount > 0) out.income += total;
    else out.spending += total;
  }
  return out;
}
