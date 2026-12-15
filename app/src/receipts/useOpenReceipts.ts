// This phone's receipt state, and the receipts still waiting for a
// transaction: not linked, not dismissed and not hidden.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { candidatesFor } from './match';
import type { Receipt } from './parse';
import { transactionsAround } from './check';
import { loadLinks, loadState, subscribe } from './store';
import type { ReceiptLink } from './store';

// useSyncExternalStore needs the same object back until something changes.
let snapshot = loadState();
subscribe(() => {
  snapshot = loadState();
});

export function useDeviceState() {
  return useSyncExternalStore(
    listener => subscribe(listener),
    () => snapshot,
  );
}

export function useOpenReceipts(): Receipt[] | null {
  const state = useDeviceState();
  const [loaded, setLoaded] = useState<{ links: Map<string, ReceiptLink>; dismissed: Set<string> } | null>(null);
  useEffect(() => {
    let live = true;
    void loadLinks().then(l => {
      if (live) setLoaded(l);
    });
    return () => {
      live = false;
    };
  }, [state]);
  return useMemo(() => {
    if (!loaded) return null;
    const linked = new Set([...loaded.links.values()].map(l => l.messageId));
    const hidden = new Set(state.hidden);
    return state.receipts.filter(r => !linked.has(r.messageId) && !loaded.dismissed.has(r.messageId) && !hidden.has(r.messageId));
  }, [loaded, state]);
}

/** How many waiting receipts could belong to a charge in this account. */
export function useWaitingForAccount(accountId: string | undefined) {
  const open = useOpenReceipts();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!accountId || !open || open.length === 0) {
      setCount(0);
      return;
    }
    let live = true;
    void transactionsAround(open).then(txs => {
      if (!live) return;
      const mine = txs.filter(tx => tx.account === accountId);
      setCount(open.filter(r => candidatesFor(r, mine).length > 0).length);
    });
    return () => {
      live = false;
    };
  }, [accountId, open]);
  return count;
}
