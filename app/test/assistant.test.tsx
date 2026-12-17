// The assistant from end to end with the demo budget: the Ask sheet opened
// from the budget sends what it should to OpenRouter (a stand-in here), its
// tools read the real budget, suggestions wait on the Review screen, applying
// changes the budget, and one Undo puts everything back. Also the limits.
import { send } from '@actual-app/core/platform/client/connection';
import { currentDay, currentMonth } from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { lastRequest } from '../src/assistant/agent';
import { setTransportForTests, type ApiResponse } from '../src/assistant/openrouter';
import { addSpend, resetAssistantSettings, updateSettings } from '../src/assistant/settings';
import { monthValues } from '../src/assistant/tools';

import { renderApp, screen, waitFor, within } from './harness/render';

const T = { timeout: 30000 };

let app: Awaited<ReturnType<typeof renderApp>>;
let food: string;
let general: string;
let payee: string;
const gas = [crypto.randomUUID(), crypto.randomUUID()];

type Body = { messages: Array<{ role: string; content: string | null }>; provider?: Record<string, unknown>; tools?: unknown[]; model?: string };
let script: Array<(body: Body) => ApiResponse> = [];
const calls: Array<{ path: string; body: Body }> = [];

const toolCall = (name: string, args: unknown, id = name) => ({
  status: 200,
  body: {
    choices: [{ message: { content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
    usage: { cost: 0.001 },
  },
});
const answer = (text: string) => ({ status: 200, body: { choices: [{ message: { content: text } }], usage: { cost: 0.0005 } } });
const lastTool = (body: Body) => JSON.parse([...body.messages].reverse().find(m => m.role === 'tool')!.content!) as Record<string, unknown>;

beforeAll(async () => {
  resetAssistantSettings();
  setTransportForTests(async (path, init) => {
    calls.push({ path, body: init.body as Body });
    if (path === '/key') return { status: 200, body: { data: { usage_monthly: 0.42, limit: 5, limit_remaining: 4.58 } } };
    if (path.startsWith('/models')) {
      return {
        status: 200,
        body: {
          data: [
            { id: 'test/model', name: 'Test model', context_length: 200000, created: 1, pricing: { prompt: '0.000001', completion: '0.000002' } },
            { id: 'openai/sol-mini', name: 'OpenAI: Sol Mini', context_length: 400000, created: 3, pricing: { prompt: '0.00000015', completion: '0.0000006' } },
            { id: 'anthropic/claude-big', name: 'Anthropic: Claude Big', context_length: 1000000, created: 2, pricing: { prompt: '0.000003', completion: '0.000015' } },
            { id: 'google/flash-preview', name: 'Google: Flash Preview', context_length: 1000000, created: 4, pricing: { prompt: '0.0000001', completion: '0.0000004' } },
          ],
        },
      };
    }
    if (path === '/endpoints/zdr') {
      return {
        status: 200,
        body: {
          data: [
            { model_id: 'openai/sol-mini', supported_parameters: ['tools'] },
            { model_id: 'anthropic/claude-big', supported_parameters: ['tools'] },
            { model_id: 'test/model', supported_parameters: ['tools'] },
          ],
        },
      };
    }
    const next = script.shift();
    if (!next) throw new Error('No more scripted answers');
    return next(init.body as Body);
  });

  app = await renderApp('#/');
  const files = await screen.findByTestId('budget-files', {}, T);
  await app.user.click(within(files).getByRole('button', { name: /demo/i }));
  await screen.findByTestId('to-budget', {}, { timeout: 60000 });

  const id = async (table: string, name: string) =>
    ((await aqlQuery(q(table).filter({ name }).select('id'))).data as Array<{ id: string }>)[0].id;
  const account = await id('accounts', 'Bank of America');
  food = await id('categories', 'Food');
  general = await id('categories', 'General');
  payee = (await send('payee-create', { name: 'Costco Gas' })) as string;
  await send('transactions-batch-update', {
    added: [
      { id: gas[0], account, payee, category: food, amount: -4820, date: currentDay() },
      { id: gas[1], account, payee, category: food, amount: -5210, date: currentDay() },
    ],
  } as never);
}, 240000);

afterAll(() => {
  setTransportForTests(null);
  resetAssistantSettings();
  app?.unmount();
});

beforeEach(() => {
  script = [];
  calls.length = 0;
});

async function openAsk() {
  window.location.hash = '#/budget';
  await screen.findByTestId('to-budget', {}, T);
  await app.user.click(await screen.findByTestId('ask-button', {}, T));
  return screen.findByTestId('ask-sheet', {}, T);
}

async function closeAsk() {
  const sheet = screen.queryByTestId('ask-sheet');
  if (sheet) await app.user.click(within(sheet).getByRole('button', { name: 'Close' }));
}

async function ask(question: string) {
  await app.user.type(screen.getByTestId('ask-input'), question);
  await app.user.click(screen.getByTestId('ask-send'));
}

const categoryOf = async (ids: string[]) =>
  ((await aqlQuery(q('transactions').filter({ id: { $oneof: ids } }).select(['id', 'category']))).data as Array<{ category: string }>).map(t => t.category);

test('pick a model in Settings', async () => {
  window.location.hash = '#/preferences/assistant';
  await screen.findByTestId('assistant-connected', {}, T);
  expect(screen.getByText('$0.42')).toBeTruthy();
  await app.user.click(await screen.findByTestId('assistant-model', {}, T));
  await screen.findByTestId('model-picker', {}, T);

  // Recommended: established makers only, no previews, kept to models that keep no data.
  const recommended = await screen.findByTestId('model-recommended', {}, T);
  const ids = within(recommended).getAllByTestId('model-recommended-row').map(r => r.getAttribute('data-model'));
  expect(ids).toEqual(['openai/sol-mini', 'anthropic/claude-big']);
  expect(within(recommended).getByText(/Light and cheap · About 0\.5¢ a question/)).toBeTruthy();

  // Search the full list; the no-data filter hides the preview model.
  const all = screen.getByTestId('model-all');
  expect(within(all).queryByText('Google: Flash Preview')).toBeNull();
  await app.user.type(screen.getByTestId('model-search'), 'test');
  await waitFor(() => expect(within(screen.getByTestId('model-all')).getAllByTestId('model-row')).toHaveLength(1), T);
  await app.user.click(within(screen.getByTestId('model-all')).getByTestId('model-row'));

  await screen.findByTestId('assistant-settings', {}, T);
  expect(JSON.parse(localStorage.getItem('budgetier.assistant')!).model).toBe('test/model');
  await waitFor(() => expect(screen.getByTestId('assistant-model').textContent).toMatch(/Test model.*About \$0\.03 a question/), T);
});

test('ask from the budget, review the suggestions, apply them, then undo', async () => {
  const month = currentMonth();
  const before = await monthValues('envelope', month);
  const sheet = await openAsk();
  expect(within(sheet).getByTestId('ask-context').textContent).toMatch(/\d{4}/);

  script = [
    () => toolCall('find_transactions', { payee_search: 'Costco Gas', month }),
    body => {
      const found = lastTool(body).transactions as Array<{ id: string; payee_id: string }>;
      return {
        status: 200,
        body: {
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  { id: 'a', type: 'function', function: { name: 'propose_categorize', arguments: JSON.stringify({ transaction_ids: found.map(t => t.id), category_id: general, reason: 'Gas isn’t groceries.' }) } },
                  { id: 'b', type: 'function', function: { name: 'propose_move_money', arguments: JSON.stringify({ month, from_category_id: food, to_category_id: general, amount: 10 }) } },
                  { id: 'c', type: 'function', function: { name: 'propose_add_rule', arguments: JSON.stringify({ payee_id: found[0].payee_id, category_id: general }) } },
                ],
              },
            },
          ],
          usage: { cost: 0.002 },
        },
      };
    },
    () => answer('Two Costco Gas charges were filed under Food. I suggested three fixes; they are ready to review.'),
  ];
  await ask('Why is Food over?');

  await screen.findByText(/ready to review/, {}, T);
  expect(screen.getByText(/Searched transactions for “Costco Gas”/)).toBeTruthy();

  // What went to OpenRouter: the model, the tools, the privacy settings, and the screen.
  const first = calls[0].body;
  expect(first.model).toBe('test/model');
  expect(first.provider).toEqual({ zdr: true, data_collection: 'deny', require_parameters: true });
  expect((first.tools as unknown[]).length).toBeGreaterThan(5);
  expect(first.messages[0].content).toMatch(/envelope budget for/);
  expect(first.messages[0].content).toMatch(/never say a change was made/i);
  expect(lastRequest()?.body).toBe(calls[2].body);
  // Nothing changed yet.
  expect(await categoryOf(gas)).toEqual([food, food]);

  await app.user.click(screen.getByTestId('ask-review'));
  await screen.findByTestId('assistant-review', {}, T);
  const items = screen.getAllByTestId('review-item');
  expect(items.map(i => i.textContent)).toEqual([
    expect.stringMatching(/Categorize 2 Costco Gas transactions as General.*Food → General · \$?100\.30.*Gas isn’t groceries\./),
    expect.stringMatching(/Move \$?10\.00 from Food to General/),
    expect.stringMatching(/New rule: Costco Gas → General/),
  ]);
  await app.user.click(screen.getByTestId('review-apply'));

  await waitFor(async () => expect(await categoryOf(gas)).toEqual([general, general]), T);
  const after = await monthValues('envelope', month);
  expect(after.get(`budget-${food}`)).toBe((before.get(`budget-${food}`) ?? 0) - 1000);
  expect(after.get(`budget-${general}`)).toBe((before.get(`budget-${general}`) ?? 0) + 1000);
  const rules = (await send('rules-get')) as Array<{ id: string; conditions: Array<{ value: unknown }>; actions: Array<{ value: unknown }> }>;
  expect(rules.some(r => r.conditions[0]?.value === payee && r.actions[0]?.value === general)).toBe(true);

  // One Undo puts everything back.
  await app.user.click(await screen.findByRole('button', { name: 'Undo' }, T));
  await waitFor(async () => expect(await categoryOf(gas)).toEqual([food, food]), T);
  const undone = await monthValues('envelope', month);
  expect(undone.get(`budget-${food}`)).toBe(before.get(`budget-${food}`));
  expect(undone.get(`budget-${general}`)).toBe(before.get(`budget-${general}`));
  const rulesAfter = (await send('rules-get')) as Array<{ conditions: Array<{ value: unknown }> }>;
  expect(rulesAfter.some(r => r.conditions[0]?.value === payee)).toBe(false);

  // Both are in Recent changes, marked undone.
  window.location.hash = '#/changes';
  const entries = await screen.findAllByTestId('change-entry', {}, T);
  const text = entries.map(e => e.textContent ?? '');
  expect(text.some(x => /Budget changes from the assistant.*Undone/.test(x))).toBe(true);
  expect(text.some(x => /Categorized 2 transactions with the assistant.*Undone/.test(x))).toBe(true);
  window.location.hash = '#/budget';
});

test('if one suggestion fails, the ones before it are taken back', async () => {
  const { applyProposals, ApplyError } = await import('../src/assistant/apply');
  const month = currentMonth();
  const before = await monthValues('envelope', month);
  const error = await applyProposals(
    [
      { id: 'one', kind: 'set-budget', month, categoryId: food, amount: (before.get(`budget-${food}`) ?? 0) + 4321, title: '', detail: '', reason: '' },
      { id: 'two', kind: 'categorize', transactionIds: gas, categoryId: general, title: '', detail: '', reason: '' },
      { id: 'three', kind: 'not a change' } as never,
    ],
    'envelope',
  ).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApplyError);
  expect((error as InstanceType<typeof ApplyError>).rolledBack).toBe(true);
  expect((await monthValues('envelope', month)).get(`budget-${food}`)).toBe(before.get(`budget-${food}`));
  expect(await categoryOf(gas)).toEqual([food, food]);
});

test('skills: chips start one with its steps, and the model can read one', async () => {
  // Five new Costco Gas charges with no category; Costco Gas went to Food before.
  const account = ((await aqlQuery(q('accounts').filter({ name: 'Bank of America' }).select('id'))).data as Array<{ id: string }>)[0].id;
  const fresh = Array.from({ length: 5 }, () => crypto.randomUUID());
  await send('transactions-batch-update', {
    added: fresh.map((id, i) => ({ id, account, payee, category: null, amount: -3000 - i, date: currentDay() })),
  } as never);
  try {
    window.location.hash = '#/budget';
    await screen.findByTestId('to-budget', {}, T);
    // The app noticed something a skill can help with.
    await screen.findByTestId('ask-hint', {}, T);
    const sheet = await openAsk();
    if (within(sheet).queryByTestId('ask-new')) await app.user.click(within(sheet).getByTestId('ask-new'));
    const chip = await within(sheet).findByTestId('ask-skill-categorize', {}, T);
    await waitFor(() => expect(within(sheet).getByTestId('ask-skill-categorize').textContent).toMatch(/Categorize \d+ new transactions/), T);
    expect(within(sheet).getByTestId('ask-skill-cover-overspending')).toBeTruthy();
    expect(within(sheet).getByTestId('ask-skill-spending-questions')).toBeTruthy();
    expect(within(sheet).getByTestId('ask-skill-month-end')).toBeTruthy();

    let system = '';
    script = [
      body => {
        system = body.messages[0].content ?? '';
        return toolCall('find_transactions', { uncategorized: true, limit: 60 });
      },
      body => {
        const found = lastTool(body).transactions as Array<{ id: string; payee_id: string }>;
        expect(found.filter(t => (fresh as string[]).includes(t.id))).toHaveLength(5);
        return toolCall('payee_history', { payee_ids: [...new Set(found.map(t => t.payee_id))] });
      },
      body => {
        const history = lastTool(body).payees as Array<{ payee_id: string; categories: Array<{ category: string; count: number }> }>;
        const gasHistory = history.find(p => p.payee_id === payee)!;
        expect(gasHistory.categories[0]).toMatchObject({ category: 'Food', count: 2 });
        return toolCall('list_rules', {});
      },
      body => {
        const result = lastTool(body) as { rules: unknown[]; payees_with_category_rule: Array<{ payee_id: string }> };
        expect(Array.isArray(result.rules)).toBe(true);
        expect(result.payees_with_category_rule.some(p => p.payee_id === payee)).toBe(false);
        return answer('Five Costco Gas charges look like Food, as before. Nothing suggested in this test.');
      },
    ];
    await app.user.click(chip);
    await screen.findByText(/Nothing suggested in this test/, {}, T);
    expect(system).toMatch(/Follow these steps now/);
    expect(system).toMatch(/payee_history/);
    expect(screen.getByText(/Looked at how payees were categorized before/)).toBeTruthy();
    expect(screen.getByText(/Looked at rules/)).toBeTruthy();

    // A typed question: the model sees the list of skills and reads one.
    await app.user.click(screen.getByTestId('ask-new'));
    script = [
      body => {
        expect(body.messages[0].content).toMatch(/- cover-overspending:/);
        expect(body.messages[0].content).not.toMatch(/Follow these steps now/);
        return toolCall('use_skill', { name: 'cover-overspending' });
      },
      body => {
        expect(String(lastTool(body).steps)).toMatch(/propose_move_money/);
        return answer('Nothing is overspent.');
      },
    ];
    await ask('Can you fix my overspending?');
    await screen.findByText('Nothing is overspent.', {}, T);
    expect(screen.getByText(/Followed the steps for “Cover overspending”/)).toBeTruthy();
    await closeAsk();
  } finally {
    await send('transactions-batch-update', { deleted: fresh.map(id => ({ id })) } as never);
  }
});

test('answers show their markdown formatted, and repeated steps show once', async () => {
  await openAsk();
  if (screen.queryByTestId('ask-new')) await app.user.click(screen.getByTestId('ask-new'));
  script = [
    () => toolCall('upcoming_bills', {}, 'b1'),
    () => toolCall('find_transactions', { month: currentMonth() }, 't1'),
    () => toolCall('upcoming_bills', {}, 'b2'),
    () => toolCall('find_transactions', { month: currentMonth() }, 't2'),
    () =>
      answer(
        [
          'Watch these for the rest of the month:',
          '- **Groceries** is *already* over.',
          '- **Dining out** has [little left](https://example.com).',
          '',
          '<b>Bills</b> still to come: **$120.00**',
        ].join('\n'),
      ),
  ];
  await ask('What should I be careful **with**?');
  const answered = await screen.findByTestId('ask-answer', {}, T);
  // The bold and the list are drawn, not shown as asterisks and dashes.
  expect(answered.textContent).not.toMatch(/\*\*|^- /m);
  expect([...answered.querySelectorAll('strong')].map(b => b.textContent)).toEqual(['Groceries', 'Dining out', '$120.00']);
  expect(answered.querySelector('em')?.textContent).toBe('already');
  expect([...answered.querySelectorAll('ul > li')].map(li => li.textContent)).toEqual(['Groceries is already over.', 'Dining out has little left.']);
  // No links to tap and no HTML from the model.
  expect(answered.querySelector('a')).toBeNull();
  expect(answered.querySelector('b')).toBeNull();
  expect(answered.textContent).toContain('<b>Bills</b> still to come');
  // The person's own question stays exactly as they typed it.
  expect(screen.getAllByTestId('ask-user').at(-1)!.textContent).toBe('What should I be careful **with**?');
  // Two lookups of each kind show as one step each, with a count.
  const steps = screen.getAllByTestId('ask-step').map(s => s.textContent?.trim());
  expect(steps).toEqual([
    'Looked at bills due in the next 30 days (2 times)',
    expect.stringMatching(/^Looked through transactions from \w+ \d{4} \(2 times\)$/),
  ]);
  await closeAsk();
});

test('Stop drops what the model was about to suggest', async () => {
  await openAsk();
  await app.user.click(screen.getByTestId('ask-new'));
  const readyBefore = screen.queryByTestId('ask-review')?.textContent ?? null;
  let release!: () => void;
  const held = new Promise<void>(r => (release = r));
  // The model is still answering when Stop is tapped, and its answer
  // suggests a change.
  script = [
    (() =>
      held.then(() =>
        toolCall('propose_move_money', { month: currentMonth(), from_category_id: food, to_category_id: general, amount: 5 }),
      )) as unknown as (body: Body) => ApiResponse,
  ];
  await ask('Move some money to General');
  const working = await screen.findByTestId('ask-working', {}, T);
  await app.user.click(within(working).getByRole('button', { name: 'Stop' }));
  release();
  await waitFor(() => expect(calls).toHaveLength(1), T);
  await new Promise(r => setTimeout(r, 300));
  expect(screen.queryByTestId('ask-review')?.textContent ?? null).toBe(readyBefore);
  await closeAsk();
});

test('a question stops at the step limit', async () => {
  updateSettings({ maxSteps: 4 });
  await openAsk();
  await app.user.click(screen.getByTestId('ask-new'));
  script = Array.from({ length: 10 }, () => () => toolCall('get_budget_month', {}));
  await ask('Keep looking');
  await screen.findByText(/stopped after 4 steps/, {}, T);
  expect(calls).toHaveLength(4);
  updateSettings({ maxSteps: 8 });
  await closeAsk();
});

test('nothing is sent once this month’s limit is used', async () => {
  updateSettings({ monthlyLimitUsd: 0.5 });
  addSpend(0.6);
  await openAsk();
  await ask('How am I doing?');
  await screen.findByText(/used this month’s assistant limit of \$0\.50/, {}, T);
  expect(calls).toHaveLength(0);
  await closeAsk();
});

test('without a key, the sheet offers to set up the assistant', async () => {
  setTransportForTests(null);
  await openAsk();
  await screen.findByTestId('ask-connect', {}, T);
  await closeAsk();
});

test('without a key, Settings offers a code sign-in and pasting a key', async () => {
  setTransportForTests(null);
  const opened: string[] = [];
  const tab = { location: { href: '' } };
  const realOpen = window.open;
  window.open = ((url?: string | URL) => {
    if (url) opened.push(String(url));
    return tab as unknown as Window;
  }) as typeof window.open;
  try {
    window.location.hash = '#/preferences/assistant';
    await app.user.click(await screen.findByTestId('assistant-use-code', {}, T));
    await screen.findByTestId('assistant-code-steps', {}, T);
    await waitFor(() => expect(tab.location.href).toMatch(/^https:\/\/openrouter\.ai\/auth\?/), T);
    expect(new URL(tab.location.href).searchParams.has('callback_url')).toBe(false);
    expect(screen.getByTestId('assistant-entry')).toBeTruthy();

    await app.user.click(screen.getByTestId('assistant-paste-key'));
    expect(screen.queryByTestId('assistant-code-steps')).toBeNull();
    await app.user.click(screen.getByTestId('assistant-keys-page'));
    await waitFor(() => expect(tab.location.href).toBe('https://openrouter.ai/settings/keys'), T);
    await app.user.click(screen.getByTestId('assistant-entry-cancel'));
    await screen.findByTestId('assistant-sign-in', {}, T);
  } finally {
    window.open = realOpen;
    window.location.hash = '#/';
  }
});
