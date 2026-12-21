// Each login on the Actual server has its own receipts state on a phone or
// in a browser: its Gmail address, what it has read and its list. Two
// people sharing a device never see each other's.
import { Gmail, setHelperForTests, setTokenProvider } from '../src/receipts/gmail';
import { emptyState, loadState, otherLoginsEmails, saveState, setReceiptsLogin } from '../src/receipts/store';

const zak = { offline: false, userId: 'user-zak' };
const sam = { offline: false, userId: 'user-sam' };

beforeEach(() => {
  localStorage.clear();
  // Back to "no logins" (a budget with no server).
  setReceiptsLogin({ offline: false });
});

afterEach(() => {
  setTokenProvider(null);
  vi.unstubAllGlobals();
});

test('each login keeps its own Gmail and receipts', () => {
  setReceiptsLogin(zak);
  saveState({ ...emptyState(), connected: true, email: 'zak@example.com', seen: ['m1'] });

  setReceiptsLogin(sam);
  expect(loadState()).toMatchObject({ connected: false, email: null, seen: [] });
  expect(otherLoginsEmails()).toEqual(['zak@example.com']);
  saveState({ ...emptyState(), connected: true, email: 'sam@example.com' });

  setReceiptsLogin(zak);
  expect(loadState()).toMatchObject({ connected: true, email: 'zak@example.com', seen: ['m1'] });
  expect(otherLoginsEmails()).toEqual(['sam@example.com']);
});

test('offline, the last login stays; with no server there are no logins', () => {
  setReceiptsLogin(zak);
  saveState({ ...emptyState(), connected: true, email: 'zak@example.com' });
  setReceiptsLogin({ offline: true });
  setReceiptsLogin(null);
  expect(loadState().email).toBe('zak@example.com');
  setReceiptsLogin({ offline: false });
  expect(loadState().connected).toBe(false);
});

test('what was saved before logins had their own goes to the first login, once', () => {
  localStorage.setItem('budgetier.receipts', JSON.stringify({ ...emptyState(), connected: true, email: 'zak@example.com', seen: ['m1'] }));
  setReceiptsLogin(zak);
  expect(loadState()).toMatchObject({ connected: true, email: 'zak@example.com', seen: ['m1'] });
  expect(localStorage.getItem('budgetier.receipts')).toBeNull();

  setReceiptsLogin(sam);
  expect(loadState().connected).toBe(false);
});

test('on the phone, Gmail is asked for the address this login connected', async () => {
  setHelperForTests(false);
  const asked: Array<string | null | undefined> = [];
  setTokenProvider({
    get: async (_interactive, account) => {
      asked.push(account);
      return 'token';
    },
    clear: async () => {},
  });
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ emailAddress: 'sam@example.com' }), { status: 200 }));
  await new Gmail(false, 'sam@example.com').profile();
  await new Gmail(true).profile();
  expect(asked).toEqual(['sam@example.com', null]);
});
