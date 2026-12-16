// Asks RentCast about homes that are due, by itself: a while after the budget
// opens and when the app comes back to the front, at most every 6 hours on
// this device. Each home is checked once a month (or every 3 months) across
// all devices, because when it was last checked is saved in the budget.
// Checks stop at 45 a month so the free 50 aren't used up. A failure is
// saved on the home and shown on the Home values screen.
import { useEffect } from 'react';

import { AUTO_CHECKS, checkHome, isDue, loadHomes, loadUsage } from './homes';
import { isConnected } from './rentcast';

const EVERY = 6 * 60 * 60 * 1000;
const LAST = 'budgetier.homevalues.lastAuto';
let running = false;

export async function checkDueHomes(now = Date.now()) {
  if (running) return;
  running = true;
  try {
    const due = [...(await loadHomes()).entries()].filter(([, home]) => isDue(home, now));
    if (due.length === 0 || !(await isConnected())) return;
    for (const [id] of due) {
      if ((await loadUsage()) >= AUTO_CHECKS) return;
      // Another device may have checked since the list was read.
      const fresh = (await loadHomes()).get(id);
      if (!fresh || !isDue(fresh, Date.now())) continue;
      await checkHome(id, { auto: true }).catch(() => undefined);
    }
  } finally {
    running = false;
  }
}

export function useHomeValueAutoCheck() {
  useEffect(() => {
    const maybe = () => {
      let last = 0;
      try {
        last = Number(localStorage.getItem(LAST)) || 0;
      } catch {
        // No storage: check anyway.
      }
      if (Date.now() - last < EVERY) return;
      try {
        localStorage.setItem(LAST, String(Date.now()));
      } catch {
        // Nothing to save to.
      }
      checkDueHomes().catch(() => undefined);
    };
    // Wait for the first sync, so a check another device made is seen.
    const timer = setTimeout(maybe, 15000);
    const onVisible = () => document.visibilityState === 'visible' && maybe();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
}
