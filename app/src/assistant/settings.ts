// The assistant's settings, kept on this device only. Nothing here is synced
// with the budget: each phone or browser connects its own OpenRouter account
// and keeps its own spending count.
import { useSyncExternalStore } from 'react';

export type AssistantSettings = {
  /** OpenRouter model id, like "vendor/model". Empty until one is picked. */
  model: string;
  /** Stop asking once this much (US dollars) was spent this month on this device. */
  monthlyLimitUsd: number;
  /** The most model calls one question may take. */
  maxSteps: number;
  /** Only send to providers that keep no data (OpenRouter's zero data retention). */
  zdr: boolean;
  /** Send transaction notes along with transactions. */
  sendNotes: boolean;
  /** Show the Ask button on the budget, accounts and transactions. */
  showButton: boolean;
};

export const DEFAULT_SETTINGS: AssistantSettings = {
  model: '',
  monthlyLimitUsd: 5,
  maxSteps: 8,
  zdr: true,
  sendNotes: false,
  showButton: true,
};

const SETTINGS_KEY = 'budgetier.assistant';
const SPEND_KEY = 'budgetier.assistant.spend';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

let cached: AssistantSettings | null = null;

export function getSettings(): AssistantSettings {
  if (cached) return cached;
  let saved: Partial<AssistantSettings> = {};
  try {
    saved = JSON.parse(storage()?.getItem(SETTINGS_KEY) ?? '{}') as Partial<AssistantSettings>;
  } catch {
    saved = {};
  }
  cached = { ...DEFAULT_SETTINGS, ...saved };
  return cached;
}

export function updateSettings(change: Partial<AssistantSettings>) {
  cached = { ...getSettings(), ...change };
  storage()?.setItem(SETTINGS_KEY, JSON.stringify(cached));
  notify();
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAssistantSettings() {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

// ---- Spending, counted per calendar month on this device ----

type Spend = { month: string; usd: number };

const thisMonth = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

let spendCache: Spend | null = null;

export function getSpend(): Spend {
  const month = thisMonth();
  if (spendCache?.month === month) return spendCache;
  let saved: Spend | null = null;
  try {
    saved = JSON.parse(storage()?.getItem(SPEND_KEY) ?? 'null') as Spend | null;
  } catch {
    saved = null;
  }
  spendCache = saved && saved.month === month ? saved : { month, usd: 0 };
  return spendCache;
}

export function addSpend(usd: number) {
  if (!(usd > 0)) return;
  const current = getSpend();
  spendCache = { month: current.month, usd: current.usd + usd };
  storage()?.setItem(SPEND_KEY, JSON.stringify(spendCache));
  notify();
}

export function useSpend() {
  return useSyncExternalStore(subscribe, getSpend, getSpend);
}

/** For tests. */
export function resetAssistantSettings() {
  cached = null;
  spendCache = null;
  storage()?.removeItem(SETTINGS_KEY);
  storage()?.removeItem(SPEND_KEY);
  notify();
}
