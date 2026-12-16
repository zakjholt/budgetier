// The model picker's catalog and recommendations, from OpenRouter-shaped data.
import { buildCatalog, formatQuestionCost, perQuestion, recommend, tierFor } from '../src/assistant/models';

const model = (id: string, prompt: number, completion: number, created: number, context = 200_000) => ({
  id,
  name: id,
  created,
  context_length: context,
  pricing: { prompt: String(prompt / 1e6), completion: String(completion / 1e6) },
});

test('a typical question is 24K tokens in and 1.6K out', () => {
  expect(perQuestion(1, 2)).toBeCloseTo(0.0272);
  expect(tierFor(0.004)).toBe('thrifty');
  expect(tierFor(0.03)).toBe('balanced');
  expect(tierFor(0.2)).toBe('capable');
  expect(tierFor(2)).toBeNull();
  expect(formatQuestionCost(0.0036)).toBe('0.4¢');
  expect(formatQuestionCost(0.0004)).toBe('0.04¢');
  expect(formatQuestionCost(0.0272)).toBe('$0.03');
});

test('recommendations: newest per maker, two makers per band, no variants or specialty models', () => {
  const catalog = buildCatalog(
    [
      model('openai/mini-old', 0.1, 0.4, 1),
      model('openai/mini-new', 0.15, 0.6, 5),
      model('openai/mini-new:free', 0, 0, 6),
      model('qwen/small', 0.05, 0.2, 4),
      model('deepseek/flash', 0.2, 0.8, 3),
      model('unknownlab/cheap', 0.01, 0.02, 9),
      model('google/flash-preview', 0.1, 0.4, 8),
      model('mistralai/tiny-context', 0.1, 0.3, 7, 32_000),
      model('anthropic/mid', 1, 5, 2),
      model('openai/big', 5, 25, 3),
    ],
    [
      { model_id: 'openai/mini-new', supported_parameters: ['tools'] },
      { model_id: 'deepseek/flash', supported_parameters: ['tools'] },
      { model_id: 'anthropic/mid', supported_parameters: ['tools'] },
      { model_id: 'qwen/small', supported_parameters: ['response_format'] },
    ],
  );
  expect(catalog.some(m => m.id.includes(':'))).toBe(false);
  expect(catalog.find(m => m.id === 'qwen/small')!.zdr).toBe(false);

  expect(recommend(catalog, false).map(m => m.id)).toEqual(['openai/mini-new', 'qwen/small', 'anthropic/mid', 'openai/big']);
  // Keeping no data narrows it to models a no-retention provider serves with tools.
  expect(recommend(catalog, true).map(m => m.id)).toEqual(['openai/mini-new', 'deepseek/flash', 'anthropic/mid']);
});

test('without the no-retention list, nothing is ruled out for it', () => {
  const catalog = buildCatalog([model('openai/mini', 0.15, 0.6, 1)], null);
  expect(catalog[0].zdr).toBeNull();
  expect(recommend(catalog, true).map(m => m.id)).toEqual(['openai/mini']);
});
