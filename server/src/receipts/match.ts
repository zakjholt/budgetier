export type MatchTxn = {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number; // cents, negative = money out
  payeeName: string;
  importedPayee: string;
  accountName: string;
  isSplit: boolean;
};

export type Candidate = {
  transactionId: string;
  date: string;
  amount: number;
  payeeName: string;
  accountName: string;
  kind: 'exact' | 'tip'; // tip: charge is a little higher than the receipt
  score: number;
};

export type MatchResult = {
  status: 'matched' | 'review' | 'unmatched';
  candidates: Candidate[];
};

const STOP = new Set(['the', 'inc', 'llc', 'com', 'www', 'store', 'shop', 'online', 'co', 'and', 'of', 'us', 'mktp', 'sq', 'tst', 'pos', 'purchase']);

export function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

/** 0..1: how much the bank's payee text looks like the merchant name. */
export function nameSimilarity(merchant: string, payee: string): number {
  const m = tokens(merchant);
  const p = tokens(payee).join(' ');
  if (m.length === 0 || !p) return 0;
  const hits = m.filter((t) => p.includes(t) || p.includes(t.slice(0, 5))).length;
  return hits / m.length;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

/**
 * Finds the bank charge for a receipt. Charges usually post 0–5 days after the
 * order (later for shipped goods), so we look from 2 days before to 10 after.
 */
export function matchReceipt(
  receipt: { merchant: string; orderDate: string; totalCents: number },
  txns: MatchTxn[],
  taken: Set<string>,
): MatchResult {
  const want = -Math.abs(receipt.totalCents);
  const candidates: Candidate[] = [];

  for (const t of txns) {
    if (taken.has(t.id) || t.amount >= 0) continue;
    const lag = daysBetween(receipt.orderDate, t.date);
    if (lag < -2 || lag > 10) continue;

    const similarity = Math.max(nameSimilarity(receipt.merchant, t.payeeName), nameSimilarity(receipt.merchant, t.importedPayee));
    let kind: Candidate['kind'] | null = null;
    if (t.amount === want) kind = 'exact';
    // A tip added after the receipt: charge up to 30% higher, and the name must match.
    else if (t.amount < want && t.amount >= Math.round(want * 1.3) && similarity >= 0.5) kind = 'tip';
    if (!kind) continue;

    const score = (kind === 'exact' ? 0.6 : 0.2) + similarity * 0.3 + Math.max(0, 0.1 - Math.abs(lag) * 0.01);
    candidates.push({
      transactionId: t.id,
      date: t.date,
      amount: t.amount,
      payeeName: t.payeeName || t.importedPayee,
      accountName: t.accountName,
      kind,
      score: Math.round(score * 1000) / 1000,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length === 0) return { status: 'unmatched', candidates };

  const [best, second] = candidates;
  const confident =
    best.kind === 'exact' && (!second || best.score - second.score >= 0.15) && (candidates.length === 1 || best.score >= 0.8);
  return { status: confident ? 'matched' : 'review', candidates: candidates.slice(0, 4) };
}
