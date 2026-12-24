// Where scanned receipts live.
//
// - A receipt still waiting for its charge is a budget note with the id
//   `scan:<id>`, so it syncs: scan on one phone, and whichever device sees
//   the charge first links it. Desktop Actual keeps these notes but doesn't
//   show them.
// - Once linked, it becomes an ordinary receipt link (`receipt:<transaction
//   id>`, see ../store.ts) and its waiting note is emptied.
// - The photo stays on the phone that took it (./photos.ts).
import { send } from '@actual-app/core/platform/client/connection';
import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { transactionsAround } from '../check';
import type { MatchTx } from '../match';
import type { Receipt } from '../parse';
import { loadLinks, NOTE_PREFIX, saveLink } from '../store';

import { matchScans } from './matchScan';
import type { Scan } from './matchScan';
import { deletePhoto } from './photos';

export const SCAN_PREFIX = 'scan:';

export function parseScanNote(note: string | null | undefined): Scan | null {
  if (!note) return null;
  try {
    const value = JSON.parse(note) as Scan;
    return value && typeof value.id === 'string' && typeof value.total === 'number' && typeof value.date === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** Scanned receipts still waiting for their charge, newest first. */
export async function loadScans(): Promise<Scan[]> {
  // Ids can't be filtered with $like, and the notes table is small.
  const { data } = (await aqlQuery(q('notes').select(['id', 'note']))) as { data: Array<{ id: string; note: string | null }> };
  return data
    .filter(row => row.id.startsWith(SCAN_PREFIX))
    .map(row => parseScanNote(row.note))
    .filter((s): s is Scan => s !== null)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveScan(scan: Scan) {
  await send('notes-save', { id: `${SCAN_PREFIX}${scan.id}`, note: JSON.stringify(scan) });
}

export async function clearScan(id: string) {
  await send('notes-save', { id: `${SCAN_PREFIX}${id}`, note: '' });
}

/** Deletes a waiting receipt and its photo. */
export async function deleteScan(id: string) {
  await clearScan(id);
  await deletePhoto(id);
}

/** The receipt link a scan becomes on its transaction. */
export function scanReceipt(scan: Scan, charged?: number): Receipt {
  return {
    messageId: `${SCAN_PREFIX}${scan.id}`,
    kind: 'order',
    merchant: scan.merchant,
    domain: '',
    orderId: null,
    date: scan.date,
    total: scan.total,
    subject: '',
    label: null,
    count: null,
    source: 'scan',
    tip: scan.tip,
    tipAdded: scan.tipAdded,
    ...(charged != null && charged !== scan.total ? { charged } : {}),
    scannedAt: scan.createdAt,
    photo: scan.photo,
  };
}

/** The scan a linked receipt came from, to put back when it's unlinked. */
export function scanFromLink(link: Receipt): Scan | null {
  if (link.source !== 'scan' || !link.messageId.startsWith(SCAN_PREFIX)) return null;
  return {
    id: link.messageId.slice(SCAN_PREFIX.length),
    merchant: link.merchant,
    date: link.date,
    total: link.total,
    tip: link.tip ?? null,
    tipAdded: !!link.tipAdded,
    createdAt: link.scannedAt ?? Date.now(),
    photo: !!link.photo,
  };
}

/** Links a scan to a charge (by hand, or because it clearly fits). */
export async function linkScan(scan: Scan, tx: Pick<MatchTx, 'id' | 'amount'>, manual = false) {
  await saveLink(tx.id, scanReceipt(scan, -tx.amount), manual);
  await clearScan(scan.id);
}

/**
 * Takes a scanned receipt off its transaction and puts it back with the
 * others waiting, so it isn't linked to that charge again.
 */
export async function unlinkScan(transactionId: string, link: Receipt) {
  const scan = scanFromLink(link);
  await send('notes-save', { id: `${NOTE_PREFIX}${transactionId}`, note: '' });
  if (scan) await saveScan({ ...scan, skip: [...(scan.skip ?? []), transactionId] });
}

/** What waiting scans could be matched to now. */
export async function scanMatches(scans?: Scan[]) {
  const waiting = scans ?? (await loadScans());
  if (waiting.length === 0) return { scans: waiting, txs: [] as MatchTx[], taken: new Set<string>(), ...matchScans([], []) };
  const { links } = await loadLinks();
  const taken = new Set(links.keys());
  // Only charges: a receipt is money out.
  const txs = (await transactionsAround(waiting.map(s => ({ date: s.date }) as Receipt))).filter(tx => tx.amount < 0);
  return { scans: waiting, txs, taken, ...matchScans(waiting, txs, taken) };
}

let running: Promise<number> | null = null;

/** Links every waiting scan that clearly fits a charge; returns how many. */
export function linkScans(): Promise<number> {
  running ??= (async () => {
    const { pairs } = await scanMatches();
    for (const { scan, tx } of pairs) await linkScan(scan, tx);
    return pairs.length;
  })().finally(() => {
    running = null;
  });
  return running;
}
