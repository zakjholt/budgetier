// Sign-in and budget files against the real sync server: sign out, sign
// back in with the server password, create a budget, close it, duplicate it
// and delete the copy.
import { closeModal } from '@actual-app/web/src/modals/modalsSlice';

import { act, renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const PASSWORD = process.env.ACTUAL_TEST_PASSWORD ?? 'test-password';

let app: Awaited<ReturnType<typeof renderApp>>;

beforeAll(async () => {
  app = await renderApp('#/');
  await screen.findByTestId('budget-files', {}, { timeout: 60000 });
}, 240000);

afterAll(() => app?.unmount());
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

test('sign out, then sign in with the wrong and the right password', async () => {
  const { user } = app;
  await user.click(within(screen.getByTestId('budget-files')).getByRole('button', { name: 'Sign out' }));
  const form = await screen.findByTestId('login', {}, T);

  await user.type(within(form).getByLabelText('Password'), 'not-the-password');
  await user.click(within(form).getByRole('button', { name: 'Sign in' }));
  await within(form).findByText(/password is not right/i, {}, T);

  const field = within(form).getByLabelText('Password');
  await user.clear(field);
  await user.type(field, PASSWORD);
  await user.click(within(form).getByRole('button', { name: 'Sign in' }));
  await screen.findByTestId('budget-files', {}, T);
}, 240000);

test('an OpenID return signs in and goes on to the budget list', async () => {
  // The phone app gets the token back as #/openid-cb?token=… from the
  // actualbudget:// link. A password sign-in token stands in for OpenID's.
  const { user } = app;
  await user.click(within(screen.getByTestId('budget-files')).getByRole('button', { name: 'Sign out' }));
  await screen.findByTestId('login', {}, T);
  const res = await fetch('http://localhost:5006/account/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ loginMethod: 'password', password: PASSWORD }),
  });
  const { data } = (await res.json()) as { data: { token: string } };

  act(() => {
    window.location.hash = `#/openid-cb?token=${data.token}`;
  });
  await screen.findByTestId('budget-files', {}, T);
  expect(window.location.hash).toBe('#/');
  // The server's budget list came back, not only this device's.
  await waitFor(() => expect((app.signal.store.getState() as { budgetfiles: { remoteFiles: unknown } }).budgetfiles.remoteFiles).not.toBeNull(), T);
}, 240000);

const fileIds = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="file-"]'))
    .map(el => el.dataset.testid!.slice('file-'.length))
    .filter(id => id !== 'menu');
const moreFor = (id: string) => within(screen.getByTestId(`file-${id}`)).getByRole('button', { name: /^More for / });

test('create a budget, close it, duplicate it and delete the copy', async () => {
  const { user } = app;
  // A phone set to British English: the new budget writes dates day first and starts weeks on Monday.
  const languages = Object.getOwnPropertyDescriptor(Navigator.prototype, 'languages');
  Object.defineProperty(navigator, 'languages', { value: ['en-GB'], configurable: true });
  try {
    await user.click(screen.getByRole('button', { name: 'Create a budget' }));
    await screen.findByTestId('budget-screen', {}, { timeout: 60000 });
  } finally {
    delete (navigator as unknown as Record<string, unknown>).languages;
    if (languages) Object.defineProperty(Navigator.prototype, 'languages', languages);
  }
  const state = () => app.signal.store.getState() as { prefs: { local: { id: string }; synced: Record<string, string> } };
  const id = state().prefs.local.id;
  expect(id).toBeTruthy();
  await waitFor(() => expect(state().prefs.synced).toMatchObject({ dateFormat: 'dd/MM/yyyy', firstDayOfWeekIdx: '1' }), T);
  expect(state().prefs.synced.numberFormat ?? 'comma-dot').toBe('comma-dot');

  // Close it from More.
  window.location.hash = '#/more';
  // More can re-mount while it slides in, leaving a tapped row detached, so
  // tap again until the budget list shows.
  await screen.findByTestId('switch-budget', {}, T);
  await waitFor(
    async () => {
      if (!screen.queryByTestId('budget-files')) {
        const row = screen.queryByTestId('switch-budget');
        if (row?.isConnected) await user.click(row);
      }
      expect(screen.getByTestId('budget-files')).toBeTruthy();
    },
    { timeout: 30000, interval: 2000 },
  );
  await waitFor(() => expect(fileIds()).toContain(id), T);
  const before = fileIds();

  // Duplicate it for all devices.
  await user.click(moreFor(id));
  await user.click(within(await screen.findByTestId('file-menu', {}, T)).getByRole('button', { name: 'Duplicate' }));
  const name = (await screen.findByLabelText('New Budget Name', {}, T)) as HTMLInputElement;
  expect(name.value).toMatch(/copy/i);
  const dup = await screen.findAllByRole('button', { name: /^Duplicate/ }, T);
  await user.click(dup.find(b => /all devices/i.test(b.textContent ?? '')) ?? dup[dup.length - 1]);
  await waitFor(() => expect(fileIds().length).toBe(before.length + 1), T);
  const copy = fileIds().find(f => !before.includes(f))!;
  expect(screen.getByTestId(`file-${copy}`).textContent).toMatch(/copy/i);

  // Delete the copy; the original stays.
  act(() => {
    app.signal.store.dispatch(closeModal());
  });
  await user.click(moreFor(copy));
  await user.click(within(await screen.findByTestId('file-menu', {}, T)).getByRole('button', { name: 'Delete' }));
  // A copy that has not reached the server yet offers a local delete only.
  const del = await screen.findAllByRole('button', { name: /delete file (from all devices|locally)/i }, T);
  await user.click(del[0]);
  await waitFor(() => expect(fileIds()).not.toContain(copy), T);
  expect(fileIds()).toContain(id);
}, 240000);
