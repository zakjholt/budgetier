/**
 * Spreads a charged total across items in proportion to their prices, so
 * tax, shipping, tips and discounts land with the items they belong to.
 * Uses largest-remainder rounding: the parts always add up to the total exactly.
 */
export function allocate(totalCents: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + Math.max(b, 0), 0);
  if (weights.length === 0) return [];
  const safe = sum > 0 ? weights.map((w) => Math.max(w, 0)) : weights.map(() => 1);
  const safeSum = sum > 0 ? sum : weights.length;

  const sign = totalCents < 0 ? -1 : 1;
  const abs = Math.abs(totalCents);
  const exact = safe.map((w) => (abs * w) / safeSum);
  const floors = exact.map(Math.floor);
  let left = abs - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i] += 1;
    left -= 1;
  }
  return floors.map((v) => v * sign);
}

/** Groups allocated item amounts by category, keeping first-seen order. */
export function splitByCategory(
  chargeCents: number,
  items: { priceCents: number; categoryId: string }[],
): { categoryId: string; amount: number }[] {
  const parts = allocate(chargeCents, items.map((i) => i.priceCents));
  const byCat = new Map<string, number>();
  items.forEach((item, idx) => byCat.set(item.categoryId, (byCat.get(item.categoryId) ?? 0) + parts[idx]));
  return [...byCat.entries()].map(([categoryId, amount]) => ({ categoryId, amount }));
}
