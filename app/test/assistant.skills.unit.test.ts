// The assistant's skills: each one is listed for the model, offered on the
// right screens, and only ever suggests changes through propose_ tools.
import { systemPrompt } from '../src/assistant/agent';
import { SKILLS, skillById, skillIndex, skillsFor } from '../src/assistant/skills';
import { TOOLS } from '../src/assistant/tools';

test('the eleven skills, listed for the model', () => {
  expect(SKILLS.map(s => s.id)).toEqual([
    'categorize',
    'cover-overspending',
    'spending-questions',
    'month-end',
    'match-receipts',
    'find-bills',
    'bill-checkup',
    'fill-from-goals',
    'tune-goals',
    'rules-from-patterns',
    'unusual-charges',
  ]);
  const index = skillIndex();
  for (const s of SKILLS) expect(index).toContain(`- ${s.id}: `);
  const prompt = systemPrompt('The budget.', '2026-12-16');
  expect(prompt).toContain('call use_skill');
  expect(prompt).not.toContain('Follow these steps now');
  expect(systemPrompt('The budget.', '2026-12-16', skillById('categorize'))).toContain('Follow these steps now:\n1. Call find_transactions');
});

test('skills name only tools that exist, and change nothing themselves', () => {
  const names = new Set(TOOLS.map(t => t.name));
  for (const s of SKILLS) {
    const mentioned = s.steps.match(/\b[a-z]+_[a-z_]+\b/g) ?? [];
    const argNames = new Set(['payee_id', 'payee_ids', 'account_id', 'to_budget']);
    for (const name of mentioned.filter(n => !argNames.has(n) && /^(find|get|list|payee|propose|read|spending|upcoming|use|check|preview|goals|rule|unusual)_/.test(n))) {
      expect(names.has(name), `${s.id} names ${name}`).toBe(true);
    }
  }
  expect(skillById('spending-questions')!.steps).not.toMatch(/propose_/);
  expect(skillById('unusual-charges')!.steps).not.toMatch(/propose_/);
  expect(skillById('find-bills')!.steps).toMatch(/find_recurring_charges[\s\S]*propose_add_bill/);
  // The receipt skill reads emails and suggests; it has no way to apply anything.
  expect(skillById('match-receipts')!.steps).toMatch(/read_receipt_email/);
});

test('chips show on the screens they fit', () => {
  expect(skillsFor({ kind: 'budget', month: '2026-12' }).map(s => s.id)).toEqual(['categorize', 'cover-overspending', 'spending-questions', 'month-end', 'fill-from-goals', 'tune-goals']);
  expect(skillsFor({ kind: 'account', accountId: 'a' }).map(s => s.id)).toEqual(['categorize', 'spending-questions', 'rules-from-patterns', 'unusual-charges']);
  expect(skillsFor({ kind: 'category', categoryId: 'c', month: '2026-12' }).map(s => s.id)).toEqual(['cover-overspending', 'spending-questions', 'tune-goals']);
  expect(skillsFor({ kind: 'bills' }).map(s => s.id)).toEqual(['find-bills', 'bill-checkup']);
  expect(skillsFor({ kind: 'transaction', transactionId: 't' })).toEqual([]);
  expect(skillsFor({ kind: 'receipts' }).map(s => s.id)).toEqual(['match-receipts']);
  expect(skillsFor({ kind: 'general' }).map(s => s.id)).toEqual([
    'categorize',
    'spending-questions',
    'month-end',
    'match-receipts',
    'find-bills',
    'rules-from-patterns',
    'unusual-charges',
  ]);
});
