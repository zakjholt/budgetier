// Feature checks on the demo budget, through the Signal UI with Actual's
// real engine. Each test renders the app fresh; the backend keeps the
// demo budget open between tests, like reopening the app.
import { q } from '@actual-app/core/shared/query';
import { fireEvent } from '@testing-library/react';

import { send } from '@actual-app/core/platform/client/connection';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { closeModal } from '@actual-app/web/src/modals/modalsSlice';

import { act, renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };

let app: Awaited<ReturnType<typeof renderApp>>;

beforeAll(async () => {
  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
}, 240000);

afterAll(() => app?.unmount());

// Close any of Actual's modals a failed step left open.
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

async function openApp(hash: string) {
  window.location.hash = hash;
  await waitFor(() => expect(window.location.hash).toBe(hash));
  return app;
}

function amountText(el: HTMLElement) {
  return Number((el.textContent ?? '').replace(/[^0-9.-]/g, ''));
}

test('budget: change a category budget and see the totals move', async () => {
  const { user } = await openApp('#/budget');
  const food = await screen.findByTestId('category-Food', {}, T);
  const toBudget = await screen.findByTestId('to-budget');
  const before = amountText(toBudget);

  // Lower it, so To budget gets the difference back.
  const budgeted = amountText(within(food).getByTestId('budgeted'));
  const lower = (budgeted - 12.34).toFixed(2);
  await user.click(food);
  await user.click(within(await screen.findByTestId('category-sheet', {}, T)).getByRole('button', { name: 'Change budgeted amount' }));
  const input = (await screen.findByTestId('amount-input', {}, T)) as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: lower } });
  fireEvent.keyUp(input, { key: 'Enter' });
  await waitFor(() => expect(amountText(within(screen.getByTestId('category-Food')).getByTestId('budgeted'))).toBeCloseTo(Number(lower), 2), T);
  await waitFor(() => expect(amountText(screen.getByTestId('to-budget'))).toBeCloseTo(before + 12.34, 2), T);
}, 240000);

test('budget: move between months', async () => {
  const { user } = await openApp('#/budget');
  const month = await screen.findByTestId('month', {}, T);
  const label = month.textContent;
  await user.click(screen.getByRole('button', { name: /previous month/i }));
  await waitFor(() => expect(screen.getByTestId('month').textContent).not.toBe(label), T);
}, 240000);

test('register: search, filter and cleared toggle', async () => {
  const { user } = await openApp('#/accounts/onbudget');
  await screen.findByTestId('register', {}, T);
  await waitFor(() => expect(screen.getAllByTestId('transaction').length).toBeGreaterThan(5), T);

  await user.click(screen.getByRole('button', { name: 'Uncleared' }));
  await waitFor(() => {
    const rows = screen.queryAllByTestId('transaction');
    for (const row of rows) {
      const toggle = within(row).queryByRole('button', { name: /cleared|reconciled/i });
      if (toggle) expect(toggle).toHaveAttribute('aria-pressed', 'false');
    }
  }, T);

  await user.click(screen.getByRole('button', { name: 'All' }));
  await user.click(screen.getByRole('button', { name: 'Search' }));
  await user.type(screen.getByRole('searchbox', { name: 'Search transactions' }), 'Kroger');
  await waitFor(() => {
    const rows = screen.getAllByTestId('transaction');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.textContent).toMatch(/Kroger/i);
  }, T);
}, 240000);

test('transactions: a split, then a transfer', async () => {
  const { user } = await openApp('#/accounts');
  await user.click(await screen.findByTestId(/^account-Bank of America/, {}, T));
  await screen.findByTestId('register', {}, T);
  const accountName = screen.getByTestId('account-title').textContent!;

  // Split.
  await user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '100');
  await user.tab();
  await user.click(await screen.findByTestId('add-split'));
  await screen.findByTestId('split-0', {}, T);
  await user.type(screen.getByTestId('split-amount-0'), '60');
  await user.tab();
  await waitFor(() => expect(screen.getByTestId('split-remaining').textContent).toMatch(/40/), T);
  expect(screen.getByTestId('save-transaction')).toBeDisabled();
  await user.click(screen.getByTestId('split-fill-1'));
  await waitFor(() => expect(screen.getByTestId('split-remaining').textContent).toMatch(/0\.00/), T);
  await waitFor(() => expect(screen.getByTestId('save-transaction')).toBeEnabled(), T);
  await user.click(screen.getByTestId('save-transaction'));
  await screen.findByTestId('register', {}, T);

  const { data } = (await aqlQuery(
    q('transactions').options({ splits: 'grouped' }).filter({ amount: -10000, is_parent: true }).select('*'),
  )) as { data: Array<{ subtransactions: Array<{ amount: number }> }> };
  expect(data.length).toBeGreaterThan(0);
  expect(data[0].subtransactions.map(s => s.amount).sort()).toEqual([-6000, -4000].sort());

  // Transfer.
  await user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor', {}, T);
  await user.type(screen.getByTestId('amount'), '25');
  await user.tab();
  await user.click(screen.getByRole('tab', { name: 'Transfer' }));
  // Actual's account picker opens; pick the savings account.
  const picker = await screen.findByRole('dialog', {}, T);
  await user.click(await within(picker).findByRole('option', { name: /Ally Savings/ }, T));
  await waitFor(() => expect(screen.getByTestId('transfer-field').textContent).toMatch(/Ally Savings/), T);
  expect(screen.getByTestId('account-field').textContent).toContain(accountName);
  await user.click(screen.getByTestId('save-transaction'));
  await screen.findByTestId('register', {}, T);
  const transfers = (await aqlQuery(
    q('transactions').filter({ amount: 2500 }).select(['id', 'account.name']),
  )) as { data: Array<Record<string, unknown>> };
  expect(transfers.data.some(t => t['account.name'] === 'Ally Savings')).toBe(true);
}, 240000);

test('reports answer four questions about the month', async () => {
  const { user } = await openApp('#/reports');
  await waitFor(() => expect(screen.getByTestId('report-kept-card').textContent).toMatch(/\d/), T);
  expect(screen.getByTestId('report-in').textContent).toMatch(/\d/);
  // The plan card says what's left for discretionary spending.
  await waitFor(() => expect(screen.getByTestId('report-plan').textContent).toMatch(/left to spend|whole plan|discretionary/), T);
  expect(screen.getByTestId('report-usual').textContent).not.toBe('');
  await waitFor(() => expect(screen.getAllByTestId('report-net-worth')[0].textContent).toMatch(/\d/), T);
  expect(screen.getByTestId('report-custom')).toBeInTheDocument();

  // You choose your discretionary categories: switching one off counts one fewer.
  const count = () => Number(screen.getByTestId('report-plan-count').textContent!.match(/Counting (\d+)/)![1]);
  const before = count();
  await user.click(screen.getByTestId('report-plan-choose'));
  const list = await screen.findByTestId('report-categories', {}, T);
  const on = await waitFor(() => {
    const el = list.querySelector<HTMLElement>('[role="switch"][aria-checked="true"]');
    expect(el).not.toBeNull();
    return el!;
  }, T);
  await user.click(on);
  await waitFor(() => expect(on.getAttribute('aria-checked')).toBe('false'), T);
  await user.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => expect(count()).toBe(before - 1), T);

  // Last month is finished, and its plan says how many categories stayed within it.
  await user.click(screen.getByRole('button', { name: 'Previous month' }));
  await waitFor(() => expect(screen.getByText('Finished')).toBeInTheDocument(), T);
  await waitFor(() => expect(screen.getByTestId('report-plan').textContent).toMatch(/within plan in \d+ of \d+/), T);

  // A category opens its year against plan and a usual month.
  const line = await waitFor(() => {
    const el = screen.getByTestId('report-plan-card').querySelector<HTMLElement>('.s-plan-line');
    expect(el).not.toBeNull();
    return el!;
  }, T);
  await user.click(line);
  await screen.findByTestId('report-category-chart', {}, T);
  expect(window.location.hash).toMatch(/#\/reports\/category\/[^?]+\?month=\d{4}-\d{2}/);
  await waitFor(() => expect(screen.getByTestId('report-category-usual').textContent).toMatch(/\d/), T);
}, 240000);

test('reports: a category over plan offers Cover now, and a usual month goes on next month', async () => {
  const months = await import('@actual-app/core/shared/months');
  const month = months.currentMonth();
  const next = months.addMonths(month, 1);
  const { data } = (await aqlQuery(q('categories').filter({ name: 'Entertainment' }).select('id'))) as { data: Array<{ id: string }> };
  const id = data[0].id;
  // Over this month, and a plan next month that isn't a usual month.
  await act(() => send('budget/budget-amount', { month, category: id, amount: -2000000 }));
  await act(() => send('budget/budget-amount', { month: next, category: id, amount: 1 }));

  const { user } = await openApp(`#/reports/category/${id}?month=${month}`);
  const cover = await screen.findByTestId('report-category-cover', {}, T);
  expect(cover.textContent).toMatch(/over now/);
  const plan = await screen.findByTestId('report-category-plan-usual', {}, T);
  expect(plan.textContent).toContain(months.format(next, 'MMMM'));
  const usual = amountText(screen.getByTestId('report-category-usual'));

  // A usual month is planned for next month; this month's plan stays.
  await user.click(plan);
  await user.click(within(await screen.findByTestId('preview-sheet', {}, T)).getByTestId('preview-confirm'));
  await waitFor(() => expect(screen.queryByTestId('preview-sheet')).toBeNull(), T);
  const budgeted = async (m: string) => {
    const cells = (await send('envelope-budget-month', { month: m } as never)) as Array<{ name: string; value: number }>;
    return cells.find(c => c.name.endsWith(`budget-${id}`))?.value;
  };
  await waitFor(async () => expect(await budgeted(next)).toBe(Math.round(usual * 100)), T);
  expect(await budgeted(month)).toBe(-2000000);

  // Cover now opens the cover screen for this category.
  await user.click(screen.getByTestId('report-category-cover'));
  const screenEl = await screen.findByTestId('cover-screen', {}, T);
  expect(within(screenEl).getByText(/Entertainment is over by/)).toBeInTheDocument();
  await user.click(within(screenEl).getByRole('button', { name: 'Close' }));
  await act(() => send('budget/budget-amount', { month, category: id, amount: 10000 }));
}, 240000);

async function idOf(table: 'payees' | 'categories' | 'accounts', name: string) {
  const { data } = (await aqlQuery(q(table).filter({ name }).select('id'))) as { data: Array<{ id: string }> };
  return data[0].id;
}

test('more: payees opens Actual’s page', async () => {
  const { user } = await openApp('#/more');
  await user.click(await screen.findByTestId('nav-payees', {}, T));
  const page = await screen.findByTestId('actual-screen', {}, T);
  await waitFor(() => expect(page.textContent).toMatch(/Kroger/), T);
}, 240000);

test('more: settings is one list, and Actual’s own settings pages lead back to it', async () => {
  const { user } = await openApp('#/more');
  await user.click(await screen.findByTestId('nav-settings', {}, T));
  const plain = await screen.findByTestId('settings-screen', {}, T);
  for (const text of [/This phone/, /Hide amounts/, /Everyone using this budget/, /Early features/, /Back up/, /Encryption/, /About and repair/]) {
    expect(plain.textContent).toMatch(text);
  }
  expect(plain.textContent).not.toMatch(/All of Actual/);
  expect(within(plain).queryByTestId('hide-fraction')).toBeNull();
  for (const [hash, id] of [
    ['#/settings', 'settings-screen'],
    ['#/settings/general', 'settings-screen'],
    ['#/settings/advanced', 'about-screen'],
    ['#/settings/experimental', 'early-features-screen'],
  ]) {
    await openApp(hash);
    await screen.findByTestId(id, {}, T);
  }
}, 240000);

test('settings: early features turn on for the budget, and the row counts them', async () => {
  const { user } = await openApp('#/preferences');
  await user.click(await screen.findByTestId('nav-early', {}, T));
  const early = await screen.findByTestId('early-features-screen', {}, T);
  expect(early.textContent).not.toMatch(/Mobile calculator|Rule action templating|Native app features/);
  // Turning one on asks once first; Not now leaves it off.
  await user.click(within(early).getByTestId('early-sankeyReport'));
  const ask = await screen.findByTestId('early-confirm', {}, T);
  expect(ask.textContent).toMatch(/Turn on Sankey report\?/);
  expect(ask.textContent).toMatch(/every phone and computer/);
  await user.click(within(ask).getByRole('button', { name: 'Not now' }));
  await waitFor(() => expect(screen.queryByTestId('early-confirm')).toBeNull(), T);
  expect(within(early).getByTestId('early-sankeyReport').textContent).toMatch(/Off/);
  await user.click(within(early).getByTestId('early-sankeyReport'));
  await user.click(within(await screen.findByTestId('early-confirm', {}, T)).getByTestId('early-confirm-on'));
  await waitFor(() => expect(within(early).getByTestId('early-sankeyReport').textContent).toMatch(/On/), T);
  await openApp('#/preferences');
  await waitFor(() => expect(screen.getByTestId('nav-early').textContent).toMatch(/1 on/), T);
  await user.click(screen.getByTestId('nav-early'));
  await user.click(await screen.findByTestId('early-sankeyReport', {}, T));
  await waitFor(() => expect(screen.getByTestId('early-sankeyReport').textContent).toMatch(/Off/), T);
  expect(screen.queryByTestId('early-confirm')).toBeNull();
}, 240000);

test('settings: about and repair shows the IDs and asks before it recalculates', async () => {
  const { user } = await openApp('#/preferences/about');
  const about = await screen.findByTestId('about-screen', {}, T);
  expect(within(about).getByTestId('about-version').textContent).toMatch(/Budgetier/);
  expect(within(about).getByTestId('about-budget-id').textContent).toMatch(/Budget ID/);
  await user.click(within(about).getByTestId('repair-cache'));
  const confirm = await screen.findByTestId('repair-confirm', {}, T);
  await user.click(within(confirm).getByTestId('repair-run'));
  await waitFor(() => expect(screen.queryByTestId('repair-confirm')).toBeNull(), T);
  await waitFor(() => expect(document.body.textContent).toMatch(/The budget was recalculated/), T);
}, 240000);

test('settings: appearance switches this phone to Gumdrop and back', async () => {
  const { user } = await openApp('#/preferences');
  await user.click(await screen.findByTestId('nav-appearance', {}, T));
  const appearance = await screen.findByTestId('appearance-screen', {}, T);
  // A small budget sample, in the look being picked: totals, a group, an under and an over row.
  const sample = within(appearance).getByTestId('appearance-sample');
  expect(sample.textContent).toMatch(/To budget/);
  expect(within(sample).getByTestId('sample-under').querySelector('.s-balance')?.className).toMatch(/t-volt/);
  expect(within(sample).getByTestId('sample-over').querySelector('.s-balance')?.className).toMatch(/t-flare/);
  await user.click(screen.getByTestId('theme-gumdrop'));
  expect(document.documentElement.dataset.look).toBe('gumdrop');
  expect(screen.getByTestId('theme-gumdrop')).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('tab', { name: 'Light' }));
  expect(document.documentElement.dataset.mode).toBe('light');
  expect(JSON.parse(localStorage.getItem('budgetier.appearance')!)).toEqual({ theme: 'gumdrop', mode: 'light' });
  await user.click(screen.getByTestId('theme-signal'));
  await user.click(screen.getByRole('tab', { name: 'Dark' }));
  expect(document.documentElement.dataset.look).toBe('signal');
  expect(document.documentElement.dataset.mode).toBe('dark');
}, 240000);

test('more: connections list Gmail, banks and the assistant', async () => {
  const { user } = await openApp('#/more');
  const more = await screen.findByTestId('more', {}, T);
  for (const id of ['nav-receipts', 'nav-bank', 'nav-assistant']) {
    expect(within(more).getByTestId(id)).toBeInTheDocument();
  }
  await user.click(within(more).getByTestId('nav-bank'));
  const page = await screen.findByTestId('banks-screen', {}, T);
  expect(page.textContent).not.toMatch(/Gmail/);
  expect(within(page).getByTestId('bank-link-new')).toBeInTheDocument();
  await openApp('#/more');
  await user.click(await screen.findByTestId('nav-assistant', {}, T));
  await screen.findByTestId('assistant-settings', {}, T);
}, 240000);

test('banks: one list of accounts, and every door opens the same link screen', async () => {
  const { user } = await openApp('#/connections');
  const page = await screen.findByTestId('banks-screen', {}, T);
  // The demo budget has no linked banks, so its accounts wait under Not linked.
  const link = await within(page).findByTestId('bank-link-Bank of America', {}, T);
  await user.click(link);
  const linkScreen = await screen.findByTestId('link-bank', {}, T);
  await waitFor(() => expect(window.location.hash).toMatch(/#\/banks\/link\?account=/));
  // The test server has no bank service set up, so it says so instead of a dead end.
  await waitFor(() => expect(linkScreen.textContent).toMatch(/none is set up yet/), T);

  // From the register: the bank card offers the link for that account.
  const id = await idOf('accounts', 'Bank of America');
  await openApp(`#/accounts/${id}`);
  await user.click(await screen.findByTestId('bank-link-card', {}, T));
  await waitFor(() => expect(window.location.hash).toBe(`#/banks/link?account=${id}`));

  // From adding an account: with a server, the sheet offers Link a bank instead.
  await openApp('#/accounts');
  await user.click(await screen.findByRole('button', { name: 'Add account or group' }, T));
  await user.click(within(await screen.findByTestId('add-account-menu', {}, T)).getByRole('button', { name: 'Add an account' }));
  await user.click(within(await screen.findByTestId('add-account-sheet', {}, T)).getByTestId('add-account-link-bank'));
  await waitFor(() => expect(window.location.hash).toBe('#/banks/link'));

  // Actual's bank sync page addresses open Banks too.
  await openApp('#/bank-sync');
  await screen.findByTestId('banks-screen', {}, T);
}, 240000);

test('settings: format and budget type open the exact setting', async () => {
  const { user } = await openApp('#/preferences');
  const plain = await screen.findByTestId('settings-screen', {}, T);
  expect(plain.textContent).toMatch(/Everyone using this budget/);
  expect(plain.textContent).not.toMatch(/Assistant/);
  await user.click(within(plain).getByTestId('nav-format'));
  const format = await screen.findByTestId('format-screen', {}, T);
  await waitFor(() => expect(format.textContent).toMatch(/Number format/), T);
  expect(within(format).getByTestId('hide-fraction')).toBeInTheDocument();
  await openApp('#/preferences');
  await user.click(await screen.findByTestId('nav-budget-type', {}, T));
  const type = await screen.findByTestId('budget-type-screen', {}, T);
  await waitFor(() => expect(type.textContent).toMatch(/Switch to (tracking|envelope)/), T);
}, 240000);

test('the tab bar keeps its tab lit on screens under it', async () => {
  const tabs = [
    ['#/bills', 'More'],
    ['#/preferences', 'More'],
    ['#/dashboards', 'Reports'],
    ['#/reorder/categories', 'Budget'],
  ];
  for (const [hash, tab] of tabs) {
    await openApp(hash);
    await waitFor(() => {
      const lit = document.querySelectorAll('.s-tab[aria-current="page"]');
      expect(lit).toHaveLength(1);
      expect(lit[0].textContent).toContain(tab);
    }, T);
  }
}, 240000);

test('rules read as plain sentences and open Actual’s editor', async () => {
  const kroger = await idOf('payees', 'Kroger');
  const food = await idOf('categories', 'Food');
  await send('rule-add', {
    stage: null,
    conditionsOp: 'and',
    conditions: [{ op: 'is', field: 'payee', value: kroger, type: 'id' }],
    actions: [{ op: 'set', field: 'category', value: food, type: 'id' }],
  } as never);
  const { user } = await openApp('#/more');
  await user.click(await screen.findByTestId('nav-rules', {}, T));
  const page = await screen.findByTestId('rules-screen', {}, T);
  const row = await within(page).findByText('When the payee is Kroger, put it in Food.', {}, T);
  await user.click(row);
  await screen.findByTestId('actual-screen', {}, T);
  await waitFor(() => expect(window.location.hash).toMatch(/#\/rules\/.+/), T);
}, 240000);

test('repeat a charge as a bill, then see it under Bills', async () => {
  const { user } = app;
  const kroger = await idOf('payees', 'Kroger');
  const { data } = (await aqlQuery(
    q('transactions').filter({ payee: kroger, is_parent: false, is_child: false, transfer_id: null, schedule: null, amount: { $ne: 0 }, date: { $lte: new Date().toISOString().slice(0, 10) } }).select(['id', 'amount']).limit(1),
  )) as { data: Array<{ id: string; amount: number }> };
  const tx = data[0];
  const schedules = async () => ((await aqlQuery(q('schedules').filter({ completed: false }).select('id'))) as { data: unknown[] }).data.length;
  const before = await schedules();

  await openApp(`#/transactions/${tx.id}`);
  await user.click(await screen.findByTestId('repeat-transaction', {}, T));
  const sheet = await screen.findByTestId('repeat-sheet', {}, T);
  await user.click(within(sheet).getByRole('tab', { name: 'Monthly' }));
  await user.click(within(sheet).getByTestId('add-bill'));
  await waitFor(async () => expect(await schedules()).toBe(before + 1), T);
  const linked = (await aqlQuery(q('transactions').filter({ id: tx.id }).select('schedule'))) as { data: Array<{ schedule: string | null }> };
  expect(linked.data[0].schedule).toBeTruthy();

  await openApp('#/more');
  await user.click(await screen.findByTestId('nav-bills', {}, T));
  const bills = await screen.findByTestId('bills-screen', {}, T);
  await waitFor(() => expect(bills.textContent).toMatch(/Kroger/), T);
  // Bills is the one list now: no second All schedules page.
  expect(within(bills).queryByTestId('nav-schedules')).toBeNull();
  const id = ((await aqlQuery(q('transactions').filter({ id: tx.id }).select('schedule'))) as { data: Array<{ schedule: string }> }).data[0].schedule;
  await user.click(within(bills).getByTestId(`bill-${id}`));
  const page = await screen.findByTestId('bill-screen', {}, T);
  await waitFor(() => expect(page.textContent).toMatch(/A charge from Kroger/), T);
}, 240000);

test('after Add it goes back and says what was added; Always is offered from a payee’s second spend', async () => {
  const { user } = app;
  const name = `Corner Bakery ${Math.floor(Math.random() * 9000) + 1000}`;
  const payee = (await send('payee-create', { name })) as string;
  const account = await idOf('accounts', 'Bank of America');
  const rules = async () => ((await send('payees-get-rules', { id: payee })) as unknown[]).length;
  expect(await rules()).toBe(0);

  // First spend: back to where Add was opened, with a short message, and no rule offer yet.
  await openApp('#/budget');
  await screen.findByTestId('budget-screen', {}, T);
  window.location.hash = `#/transactions/new?account=${account}&payee=${payee}&category=Food&amount=4.5`;
  await screen.findByTestId('transaction-editor', {}, T);
  await user.click(await screen.findByTestId('save-transaction', {}, T));
  await screen.findByTestId('budget-screen', {}, T);
  await screen.findByText(`Added 4.50 at ${name} to Food.`, {}, T);
  await new Promise(r => setTimeout(r, 500));
  expect(screen.queryByRole('button', { name: 'Always' })).toBeNull();

  // Second spend: the same message asks once whether this payee always goes to Food.
  await openApp(`#/transactions/new?account=${account}&payee=${payee}&category=Food&amount=6`);
  await screen.findByTestId('transaction-editor', {}, T);
  await user.click(await screen.findByTestId('save-transaction', {}, T));
  await screen.findByText(`Added 6.00 at ${name} to Food. Always put ${name} in Food?`, {}, T);
  await user.click(screen.getByRole('button', { name: 'Always' }));
  await waitFor(async () => expect(await rules()).toBe(1), T);
}, 240000);

test('the budget menu holds the budget-wide actions', async () => {
  const { user } = await openApp('#/budget');
  await screen.findByTestId('budget-screen', {}, T);
  await user.click(screen.getByRole('button', { name: 'Budget menu' }));
  const menu = await screen.findByTestId('budget-menu', {}, T);
  for (const label of ['Add a category group', 'Reorder categories', 'Hide amounts', 'Recent changes']) {
    expect(within(menu).getByRole('button', { name: label })).toBeInTheDocument();
  }
  // Switching budgets, Settings and signing out live in More only.
  for (const label of ['Switch budget', 'Settings', 'Sign out']) {
    expect(within(menu).queryByRole('button', { name: label })).toBeNull();
  }
  await user.click(within(menu).getByRole('button', { name: 'Recent changes' }));
  await waitFor(() => expect(window.location.hash).toBe('#/changes'), T);
}, 240000);
