// Checks for new receipts by itself, for the signed-in login: when the budget opens and whenever the
// app comes back to the front, at most every 30 minutes. It never asks the
// person anything; if Gmail needs connecting again, it waits for the
// Receipts screen.
import { useEffect } from 'react';

import { useSelector } from '@actual-app/web/src/redux';

import { checkReceipts, finishHelperConnect } from './check';
import { useReceiptMerge } from './scan/useInstant';
import { useScanAutoLink } from './scan/useScans';
import { detectHelper, gmailAvailable } from './gmail';
import { loadState, setReceiptsLogin } from './store';

const EVERY = 30 * 60 * 1000;

export function useReceiptAutoCheck() {
  // Each login on the Actual server has its own Gmail and receipts list.
  // Set during render, before the screens under this one read the state.
  const user = useSelector(state => state.user.data);
  setReceiptsLogin(user);
  // Scanned paper receipts link as their charges arrive.
  useScanAutoLink();
  // Scanned receipts already in the budget take in their bank charges.
  useReceiptMerge();
  useEffect(() => {
    const maybe = () => {
      const state = loadState();
      if (!state.connected || !gmailAvailable()) return;
      if (state.lastChecked && Date.now() - state.lastChecked < EVERY) return;
      // A failure is saved with the receipts state and shown on the
      // Receipts screen, so nothing more is needed here.
      checkReceipts().catch(() => undefined);
    };
    // On the web, look for the self-hosted helper, and finish a Gmail
    // sign-in it just did.
    void detectHelper()
      .then(() => finishHelperConnect())
      .catch(() => undefined);
    const timer = setTimeout(maybe, 3000);
    const onVisible = () => document.visibilityState === 'visible' && maybe();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
