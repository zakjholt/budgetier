// Dragging a goal into another priority rewrites its priority, in notes or in
// automations, and leaves everything else as it was.
import type { Template } from '@actual-app/core/types/models/templates';

import { moveNotePriority, moveTemplatePriority, renumberNote, renumberTemplates } from '../src/goals/movePriority';

test('notes: only the lines at that priority move', () => {
  const note = ['Rent for the flat', '#template-2 1500', '#template-2 up to 300', '#template-3 50', '#template remainder', '#goal 1000'].join('\n');
  expect(moveNotePriority(note, 2, 1)).toBe(
    ['Rent for the flat', '#template-1 1500', '#template-1 up to 300', '#template-3 50', '#template remainder', '#goal 1000'].join('\n'),
  );
  // To and from no priority.
  expect(moveNotePriority('#template 100', 0, 4)).toBe('#template-4 100');
  expect(moveNotePriority('#template-4 100', 4, 0)).toBe('#template 100');
  expect(moveNotePriority('#template remainder', 0, 2)).toBe('#template remainder');
});

test('automations: the cap and the long-term goal keep no priority', () => {
  const templates = [
    { type: 'refill', directive: 'template', priority: 4 },
    { type: 'limit', amount: 35000, hold: false, period: 'monthly', directive: 'template', priority: null },
    { type: 'goal', amount: 35000, directive: 'goal' },
    { type: 'simple', monthly: 10, limit: null, directive: 'template', priority: 1 },
  ] as unknown as Template[];
  const moved = moveTemplatePriority(templates, 4, 2);
  expect(moved.map(t => ('priority' in t ? t.priority : undefined))).toEqual([2, null, undefined, 1]);
});

test('renumbering swaps numbers in one category without folding goals together', () => {
  const note = ['#template-1 100', '#template-2 up to 300', '#template-3 50', '#template remainder'].join('\n');
  expect(renumberNote(note, new Map([[1, 2], [2, 1]]))).toBe(['#template-2 100', '#template-1 up to 300', '#template-3 50', '#template remainder'].join('\n'));
  const templates = [
    { type: 'simple', monthly: 10, limit: null, directive: 'template', priority: 1 },
    { type: 'refill', directive: 'template', priority: 2 },
  ] as unknown as Template[];
  expect(renumberTemplates(templates, new Map([[1, 2], [2, 1]])).map(t => ('priority' in t ? t.priority : undefined))).toEqual([2, 1]);
});
