// Bills still to come in a month: the expected part of the Reports tab's
// Money in and out card.
import { billDates, upcomingInMonth } from '../src/reports/upcomingBills';
import type { UpcomingInput } from '../src/reports/upcomingBills';
import { dateValue } from '../src/screens/bills/bills';

const bill = (every: Parameters<typeof dateValue>[0], start: string, amount: number, next_date: string, status?: string): UpcomingInput => ({
  next_date,
  status,
  _amount: amount,
  _conditions: [
    { op: 'isapprox', field: 'date', value: dateValue(every, start) },
    { op: 'is', field: 'amount', value: amount },
  ],
});

test('a monthly paycheck on the 31st is still to come on the 28th, and drops out once paid', () => {
  const pay = bill('monthly', '2026-10-31', 320000, '2026-12-31');
  expect(billDates(pay, '2026-12')).toEqual({ all: ['2026-12-31'], left: ['2026-12-31'] });
  expect(upcomingInMonth([pay], '2026-12')).toEqual({ incomeBills: true, income: 320000, spending: 0 });

  const paid = { ...pay, status: 'paid' };
  expect(upcomingInMonth([paid], '2026-12')).toEqual({ incomeBills: true, income: 0, spending: 0 });
});

test('a paycheck paid earlier in the month still says income comes from bills', () => {
  // Paid on the 15th; Actual has moved its next date to January.
  const pay = bill('monthly', '2026-10-15', 320000, '2027-01-15');
  expect(billDates(pay, '2026-12')).toEqual({ all: ['2026-12-15'], left: [] });
  expect(upcomingInMonth([pay], '2026-12')).toEqual({ incomeBills: true, income: 0, spending: 0 });
});

test('a weekly bill counts each date left in the month', () => {
  const gym = bill('weekly', '2026-12-04', -2500, '2026-12-18');
  expect(billDates(gym, '2026-12').left).toEqual(['2026-12-18', '2026-12-25']);
  expect(upcomingInMonth([gym], '2026-12')).toEqual({ incomeBills: false, income: 0, spending: 5000 });
});

test('bills outside the month, ended or one-off and paid add nothing', () => {
  const yearly = bill('yearly', '2026-06-01', 100000, '2027-06-01');
  const ended = { ...bill('monthly', '2026-10-20', -9000, '2026-12-20'), completed: true };
  const once = bill('once', '2026-12-10', -4000, '2026-12-10', 'paid');
  const missed = bill('monthly', '2026-10-05', -6000, '2026-12-05', 'missed');
  expect(upcomingInMonth([yearly, ended, once, missed], '2026-12')).toEqual({ incomeBills: false, income: 0, spending: 6000 });
});
