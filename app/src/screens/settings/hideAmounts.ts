// Hide amounts is a choice for this phone: hiding from someone beside you
// shouldn't blur your partner's phone. It used to be saved in the budget
// (Actual's `isPrivacyEnabled`), so until this phone sets its own choice it
// follows that old setting, and nobody's amounts suddenly show.
import { useCallback, useSyncExternalStore } from 'react';

import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

const KEY = 'budgetier.hideAmounts';
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const read = () => localStorage.getItem(KEY);

export function useHideAmounts(): [boolean, (on: boolean) => void] {
  const local = useSyncExternalStore(subscribe, read, read);
  const [synced] = useSyncedPref('isPrivacyEnabled');
  const on = local === null ? String(synced) === 'true' : local === 'true';
  const set = useCallback((next: boolean) => {
    localStorage.setItem(KEY, String(next));
    listeners.forEach(listener => listener());
  }, []);
  return [on, set];
}
