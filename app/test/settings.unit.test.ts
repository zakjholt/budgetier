import { expect, test } from 'vitest';

import { repairedCount } from '../src/screens/settings/repair';

test('repair counts every fix Actual reports, and nothing else', () => {
  expect(repairedCount({ numBlankPayees: 2, numCleared: 0, numDeleted: 1, numTransfersFixed: 3, mismatchedSplits: [] })).toBe(6);
  expect(repairedCount({ numBlankPayees: 0, numCleared: 0 })).toBe(0);
  expect(repairedCount(null)).toBe(0);
  expect(repairedCount({ odd: Number.NaN, n: 1 })).toBe(1);
});
