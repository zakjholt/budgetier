// The back button's words ("< Budget") show only when they fit beside a
// whole, centred title; otherwise the back button is just its arrow
// (ui/headerFit.ts). Widths here are from a 390-point iPhone in Tide.
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { expect, test } from 'vitest';

import { labelFits } from '../src/ui/headerFit';

// Floating header: 390 wide, 12 margin each side, 8 padding inside.
const room = 390 - 24 - 16;
// Back arrow with "Budget", then the Ask button.
const backBudgetAsk = 32 + 2 + 52 + 2 + 36;
// Search, add and menu.
const threeActions = 3 * 36 + 2 * 2;

test('a long category name gets the arrow alone', () => {
  // "South Street Property Costs" in heavy type.
  expect(labelFits({ room, left: backBudgetAsk, right: threeActions, title: 300 })).toBe(false);
});

test('a short category name keeps "Budget"', () => {
  expect(labelFits({ room, left: backBudgetAsk, right: threeActions, title: 90 })).toBe(true);
});

test('the words never push a centred title off centre', () => {
  // "Settings" beside "Number and date format" with nothing on the right:
  // the title would fit, but not in the middle.
  expect(labelFits({ room, left: 32 + 2 + 62, right: 0, title: 200 })).toBe(false);
  expect(labelFits({ room, left: 32 + 2 + 62, right: 0, title: 140 })).toBe(true);
});

test('when the actions already push the title over, words as wide as them are fine', () => {
  expect(labelFits({ room, left: 32 + 2 + 40, right: 80, title: 180 })).toBe(true);
});

test('nothing measured yet, as before layout, keeps the words', () => {
  expect(labelFits({ room: 0, left: 0, right: 0, title: 0 })).toBe(true);
});

test('the header sides are never narrower than their buttons', () => {
  // Side columns that could shrink below their buttons are what made the
  // back words, Ask and actions slide over a long title.
  const css = readFileSync(path.join(__dirname, '../src/signal.css'), 'utf8');
  const rule = css.match(/\.s-header \{[^}]*\}/)?.[0] ?? '';
  expect(rule).toContain('grid-template-columns: minmax(min-content, 1fr) auto minmax(min-content, 1fr)');
});
