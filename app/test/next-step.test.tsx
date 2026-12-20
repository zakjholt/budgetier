// The budget's next-step card, the To budget math sheet, the month tools
// sheet, and the shrinking timer on notifications.
import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { closeModal } from '@actual-app/web/src/modals/modalsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { pickStep } from '../src/screens/budget/NextStep';

import { act, renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const num = (el: HTMLElement) => Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));

test('the step follows the month: fill, sort, over, cover, leftover, done', () => {
  const base = { budgetType: 'envelope' as const, toBudget: 0, budgeted: -100, uncategorized: 0, overspent: 0 };
  expect(pickStep({ ...base, budgeted: 0, toBudget: 500 })).toBe('fill');
  expect(pickStep({ ...base, uncategorized: 2, overspent: 1, toBudget: -10 })).toBe('categorize');
  expect(pickStep({ ...base, toBudget: -5, overspent: 1 })).toBe('overbudgeted');
  expect(pickStep({ ...base, overspent: 1, toBudget: 10 })).toBe('cover');
  expect(pickStep({ ...base, toBudget: 10 })).toBe('leftover');
  expect(pickStep(base)).toBe('done');
  // A tracking budget has no To budget, so it never asks to assign or cover overbudgeting.
  expect(pickStep({ ...base, budgetType: 'tracking', toBudget: -5 })).toBe('done');
});

describe('on the demo budget', () => {
  let app: Awaited<ReturnType<typeof renderApp>>;

  beforeAll(async () => {
    app = await renderApp('#/');
    const files = await screen.findByTestId('budget-files', {}, T);
    await app.user.click(within(files).getByRole('button', { name: /demo/i }));
    await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  }, 240000);

  afterAll(() => app?.unmount());
  afterEach(() => {
    app?.signal.store.dispatch(closeModal());
  });

  test('the old sheets are gone, and To budget shows how it adds up', async () => {
    const { user } = app;
    await screen.findByTestId('next-step', {}, T);
    expect(screen.queryByRole('button', { name: 'Month menu' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Budget summary' })).toBeNull();

    const toBudget = num(screen.getByTestId('to-budget'));
    await user.click(screen.getByTestId('to-budget'));
    const sheet = await screen.findByTestId('budget-math', {}, T);
    expect(num(within(sheet).getByTestId('math-total'))).toBeCloseTo(toBudget, 2);
    const parts = ['math-available', 'math-overspent', 'math-budgeted', 'math-held'].map(id => num(within(sheet).getByTestId(id)));
    expect(parts.reduce((a, b) => a + b, 0)).toBeCloseTo(toBudget, 2);
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('budget-math')).toBeNull());
  }, 240000);

  test('charges to sort don’t hide covering, and only count up to the month shown', async () => {
    const { user } = app;
    const month = monthUtils.currentMonth();
    const one = async (table: string, filter: Record<string, unknown>) =>
      ((await aqlQuery(q(table).filter(filter).select('id'))).data as { id: string }[])[0].id;
    const account = await one('accounts', { offbudget: false, closed: false });
    const gift = await one('categories', { name: 'Gift' });
    // A charge with no category today, and Gift over.
    await act(() => send('transactions-batch-update', { added: [{ id: 'quickfix-uncat', account, date: monthUtils.currentDay(), amount: -1234 }] } as never));
    await act(() => send('budget/budget-amount', { month, category: gift, amount: -5000000 }));

    const card = () => screen.getByTestId('next-step');
    await waitFor(() => expect(card().dataset.step).toBe('categorize'), T);
    // Cover is still one tap away while charges wait for a category.
    const also = await within(card()).findByTestId('next-cover-also', {}, T);
    expect(also.textContent).toMatch(/went over/);
    await user.click(also);
    await screen.findByTestId('cover-screen', {}, T);
    await user.click(within(screen.getByTestId('cover-screen')).getByRole('button', { name: 'Close' }));
    await screen.findByTestId('next-step', {}, T);

    // Last month doesn't count this month's charge.
    await user.click(screen.getByRole('button', { name: /previous month/i }));
    await waitFor(() => expect(card().dataset.step).not.toBe('categorize'), T);
    await user.click(screen.getByRole('button', { name: /next month/i }));
    await waitFor(() => expect(card().dataset.step).toBe('categorize'), T);

    await act(() => send('transactions-batch-update', { deleted: [{ id: 'quickfix-uncat' }] } as never));
    await waitFor(() => expect(card().dataset.step).not.toBe('categorize'), T);
  }, 240000);

  test('a month with nothing budgeted asks to fill it, and filling moves it on', async () => {
    const { user } = app;
    // Next month has nothing budgeted yet; this month's budget can be copied into it.
    await user.click(screen.getByRole('button', { name: /next month/i }));
    const card = await screen.findByTestId('next-step', {}, T);
    await waitFor(() => expect(screen.getByTestId('next-step').dataset.step).toBe('fill'), T);
    expect(card.textContent).toMatch(/Nothing is budgeted for/);

    await user.click(within(screen.getByTestId('next-step')).getByTestId('next-fill'));
    // It shows what it will fill first.
    await user.click(within(await screen.findByTestId('preview-sheet', {}, T)).getByTestId('preview-confirm'));
    await waitFor(() => expect(screen.getByTestId('next-step').dataset.step).not.toBe('fill'), T);
    await waitFor(() => expect(num(screen.getAllByTestId('total-budgeted')[0])).not.toBe(0), T);

    // Month tools hold the other ways to fill it, grouped in one sheet.
    await user.click(within(screen.getByTestId('next-step')).getByTestId('month-tools'));
    const tools = await screen.findByTestId('month-tools-sheet', {}, T);
    for (const name of [/copy last month/i, /3 month average/i, /set every budget to zero/i, /notes for/i]) {
      expect(within(tools).getByRole('button', { name })).toBeInTheDocument();
    }
    await user.click(within(tools).getByRole('button', { name: 'Close' }));
  }, 240000);

  test('notifications show a timer bar and close when it runs out', async () => {
    act(() => {
      app.signal.store.dispatch(addNotification({ notification: { id: 'timer-test', type: 'message', message: 'Short one', timeout: 600 } }));
    });
    const toast = (await screen.findByText('Short one')).closest('.s-toast') as HTMLElement;
    const bar = within(toast).getByTestId('toast-timer');
    expect(bar.style.animationDuration).toBe('600ms');
    await waitFor(() => expect(screen.queryByText('Short one')).toBeNull(), { timeout: 5000 });

    // A sticky one has no timer and stays.
    act(() => {
      app.signal.store.dispatch(addNotification({ notification: { id: 'sticky-test', type: 'message', message: 'Stays put', sticky: true } }));
    });
    const sticky = (await screen.findByText('Stays put')).closest('.s-toast') as HTMLElement;
    expect(within(sticky).queryByTestId('toast-timer')).toBeNull();
    await app.user.click(within(sticky).getByRole('button', { name: 'Dismiss' }));
  }, 60000);
});
