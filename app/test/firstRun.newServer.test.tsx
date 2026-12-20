// A new server's first run: an address typed with no scheme reaches a home
// server over http, the password is set, and the first budget is made and
// opened on Get started. Needs a second, never-used sync server, so it runs
// only when ACTUAL_TEST_FRESH_SERVER names one (like localhost:5007).
import { renderApp, screen, waitFor, within } from './harness/render';

const FRESH = process.env.ACTUAL_TEST_FRESH_SERVER;
const T = { timeout: 30000 };
test('new server: address without scheme, set password, budget made and opened', async ({ skip }) => {
  if (!FRESH) skip();
  const app = await renderApp('#/');
  const { user } = app;
  await screen.findByTestId('budget-files', {}, { timeout: 60000 });
  await user.click(within(screen.getByTestId('budget-files')).getByRole('button', { name: 'Sign out' }));
  await user.click(await screen.findByRole('button', { name: 'Use a different server' }, T));
  const setup = await screen.findByTestId('server-setup', {}, T);
  const input = within(setup).getByLabelText('Server address');
  await user.clear(input);
  await user.type(input, FRESH!);
  await user.click(within(setup).getByRole('button', { name: 'Connect' }));
  const form = await screen.findByTestId('bootstrap', {}, T);
  expect(within(form).queryByRole('button', { name: /demo/i })).toBeNull();
  await user.type(within(form).getByLabelText('Password'), 'pw-12345');
  await user.type(within(form).getByLabelText('Confirm password'), 'pw-12345');
  await user.click(within(form).getByRole('button', { name: 'Set password' }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });
  await waitFor(() => expect(screen.getByTestId('next-step').dataset.step).toBe('start-account'), T);
  app.unmount();
}, 240000);
