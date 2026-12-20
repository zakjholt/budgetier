// End-to-end encryption: turn it on from Signal, then check that desktop
// Actual's engine can open the budget only with the password.
import { closeModal } from '@actual-app/web/src/modals/modalsSlice';

import { desktop } from './harness/peer';
import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };
const KEY_PASSWORD = 'signal-e2e-secret';

let app: Awaited<ReturnType<typeof renderApp>>;
let syncId: string;
let fileId: string;

beforeAll(async () => {
  app = await renderApp('#/');
  await screen.findByTestId('budget-files', {}, { timeout: 60000 });
  await app.user.click(screen.getByRole('button', { name: 'Create a budget' }));
  await screen.findByTestId('budget-screen', {}, { timeout: 60000 });
  const local = (app.signal.store.getState() as { prefs: { local: { groupId: string; id: string } } }).prefs.local;
  syncId = local.groupId;
  fileId = local.id;
}, 240000);

afterAll(() => app?.unmount());
afterEach(() => {
  app?.signal.store.dispatch(closeModal());
});

test('enable encryption; desktop Actual needs the password', async () => {
  const { user } = app;
  window.location.hash = '#/preferences/encryption';
  await user.click(await screen.findByRole('button', { name: 'Enable encryption' }, { timeout: 60000 }));
  const password = await waitFor(
    () => document.querySelector<HTMLInputElement>('[role="dialog"] input[type="password"], [role="dialog"] input') ?? Promise.reject(new Error('no field')),
    T,
  );
  await user.type(password, KEY_PASSWORD);
  await user.click(await screen.findByRole('button', { name: 'Enable' }, T));
  // Settings now offers a new key instead of enabling.
  await screen.findByRole('button', { name: 'Generate new key' }, { timeout: 60000 });

  // Encrypting re-uploads the budget under a new sync id.
  await waitFor(() => {
    const now = (app.signal.store.getState() as { prefs: { local: { groupId: string } } }).prefs.local.groupId;
    expect(now).not.toBe(syncId);
    syncId = now;
  }, T);

  await expect(desktop(syncId)).rejects.toThrow(/key|password|encrypt/i);
  const peer = await desktop(syncId, { e2ePassword: KEY_PASSWORD });
  expect(peer.categories.some(c => c.name === 'Food')).toBe(true);

  // The file list marks the budget as encrypted, with its key on this device.
  window.location.hash = '#/more';
  await user.click(await screen.findByTestId('switch-budget', {}, T));
  await screen.findByTestId('budget-files', {}, T);
  await waitFor(() => expect(screen.getByTestId(`file-${fileId}`).textContent).toMatch(/Encrypted/), T);
  expect(within(screen.getByTestId(`file-${fileId}`)).queryByText(/key needed/)).toBeNull();
}, 300000);
