// Pairs scanned paper receipts with bank charges once they post.
//
// A paper receipt is matched more loosely than an email: its store name is
// read from a photo and rarely looks like the bank's description, the charge
// can post days later, and a restaurant charge includes the tip written on
// after the receipt printed. So a scan links by itself only when one charge
// clearly fits; when a few could, it waits for the person to pick.
import { nameScore } from '../match';
import type { MatchTx } from '../match';

export type Scan = {
  id: string;
  merchant: string;
  /** The day of the purchase, YYYY-MM-DD. */
  date: string;
  /** In cents, positive. */
  total: number;
  /** A tip printed on the receipt, in cents. */
  tip: number | null;
  /** A tip may be added after, so the charge can be more than the total. */
  tipAdded: boolean;
  /** When it was scanned, in milliseconds. */
  createdAt: number;
  /** Whether a photo was kept (on the phone that took it). */
  photo: boolean;
  /** Charges it was unlinked from by hand, so it isn't linked to them again. */
  skip?: string[];
};

/** Days a charge can post before (bank dates it on the day) or after the purchase. */
export const WINDOW = { before: 2, after: 10 };
/** The most a tip can add to a receipt's total: 35% and a dollar. */
export const TIP_SHARE = 0.35;

const DAY = 86400000;

function days(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);
}

export type Fit = 'exact' | 'close' | 'tip';

/** How a charge's amount fits the receipt, or null when it can't be this receipt. */
export function amountFit(scan: Pick<Scan, 'total' | 'tipAdded'>, txAmount: number): Fit | null {
  const charged = -txAmount;
  if (charged <= 0) return null;
  if (charged === scan.total) return 'exact';
  // Rounding, a card fee or a misread cent.
  if (Math.abs(charged - scan.total) <= Math.max(50, Math.round(scan.total * 0.01))) return 'close';
  if (charged > scan.total && charged <= Math.round(scan.total * (1 + TIP_SHARE)) + 100) return 'tip';
  return null;
}

export type ScanOption = { tx: MatchTx; fit: Fit; name: number; gap: number; score: number };

/** The charges that could be this receipt, best first. */
export function optionsFor(scan: Scan, txs: MatchTx[], taken: ReadonlySet<string> = new Set()): ScanOption[] {
  const skip = new Set(scan.skip ?? []);
  const receipt = { merchant: scan.merchant, domain: '' };
  const out: ScanOption[] = [];
  for (const tx of txs) {
    if (taken.has(tx.id) || skip.has(tx.id)) continue;
    const fit = amountFit(scan, tx.amount);
    if (!fit) continue;
    const gap = days(scan.date, tx.date);
    if (gap < -WINDOW.before || gap > WINDOW.after) continue;
    const name = Math.max(nameScore(receipt, tx.payeeName ?? ''), nameScore(receipt, tx.importedPayee ?? ''));
    // A bigger charge is only a tip when the receipt says one was coming,
    // or the payee looks like the store.
    if (fit === 'tip' && !scan.tipAdded && name < 0.5) continue;
    const amount = fit === 'exact' ? 3 : fit === 'close' ? 2 : 1.5;
    out.push({ tx, fit, name, gap, score: amount + name * 3 - Math.abs(gap) * 0.15 - (gap < 0 ? 0.5 : 0) });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Whether the best option is clear enough to link without asking. */
export function isClear(options: ScanOption[]) {
  const [best, next] = options;
  if (!best) return false;
  const exactOnly = best.fit === 'exact' && options.filter(o => o.fit === 'exact').length === 1;
  const sure = best.name >= 0.5 || (exactOnly && best.gap <= 7);
  if (!sure) return false;
  return !next || best.score - next.score >= 1.5;
}

export type ScanResult = {
  /** Scans to link now, each to its charge. */
  pairs: Array<{ scan: Scan; tx: MatchTx }>;
  /** Scans a few charges could be, for the person to pick from. */
  choices: Map<string, MatchTx[]>;
};

export function matchScans(scans: Scan[], txs: MatchTx[], taken: ReadonlySet<string> = new Set()): ScanResult {
  const options = scans.map(scan => ({ scan, options: optionsFor(scan, txs, taken) }));
  const pairs: ScanResult['pairs'] = [];
  const used = new Set<string>();
  // Clearest first, so two receipts never claim one charge.
  const clear = options.filter(o => isClear(o.options)).sort((a, b) => b.options[0].score - a.options[0].score);
  for (const { scan, options: list } of clear) {
    const tx = list[0].tx;
    if (used.has(tx.id)) continue;
    used.add(tx.id);
    pairs.push({ scan, tx });
  }
  const paired = new Set(pairs.map(p => p.scan.id));
  const choices = new Map<string, MatchTx[]>();
  for (const { scan, options: list } of options) {
    if (paired.has(scan.id)) continue;
    const left = list.filter(o => !used.has(o.tx.id)).map(o => o.tx);
    if (left.length > 0) choices.set(scan.id, left);
  }
  return { pairs, choices };
}
