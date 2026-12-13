// End to end through the Signal UI with Actual's real engine: open the demo
// budget, read the budget, browse accounts and add a transaction.
import { renderApp, screen, waitFor, within } from './harness/render';

test('demo budget: budget, accounts, register and a new transaction', async () => {
  const { user, unmount } = await renderApp();

  // Signed in to the test server already, so the file list shows.
  const files = await screen.findByTestId('budget-files', {}, { timeout: 30000 });
  await user.click(within(files).getByRole('button', { name: /demo/i }));

  // Budget tab.
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  expect(screen.getByTestId('month')).toBeInTheDocument();
  expect(await screen.findByTestId('category-Food')).toBeInTheDocument();

  // Accounts tab.
  await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Accounts' }));
  const netWorth = await screen.findByTestId('net-worth');
  expect(netWorth.textContent).toMatch(/\d/);
  await user.click(await screen.findByTestId(/^account-Bank of America/));

  // Register.
  await screen.findByTestId('register');
  await waitFor(() => expect(screen.getAllByTestId('transaction').length).toBeGreaterThan(5), { timeout: 30000 });
  const balanceBefore = screen.getByTestId('register-balance').textContent;

  // Add a transaction from the register.
  await user.click(screen.getByRole('button', { name: 'Add transaction' }));
  await screen.findByTestId('transaction-editor');
  const amount = screen.getByTestId('amount');
  await user.clear(amount);
  await user.type(amount, '12.34');
  await user.tab();
  await user.click(screen.getByTestId('save-transaction'));

  await screen.findByTestId('register');
  await waitFor(() => expect(screen.getByTestId('register-balance').textContent).not.toBe(balanceBefore), { timeout: 30000 });
  unmount();
}, 240000);
