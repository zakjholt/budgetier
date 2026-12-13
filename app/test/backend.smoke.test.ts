import { startBackend } from './harness/backend';

test('backend creates a budget and uploads it to the sync server', async () => {
  const lib = await startBackend();
  const res = await lib.send('create-budget', { budgetName: 'Smoke', testMode: false } as never);
  expect(res).toBeTruthy();
  const accountId = await lib.send('account-create', { name: 'Checking', balance: 100000, offBudget: false } as never);
  expect(typeof accountId).toBe('string');
  await lib.send('upload-budget' as never);
  const files = await lib.send('get-remote-files' as never);
  expect((files as any[]).some(f => f.name === 'Smoke')).toBe(true);
});
