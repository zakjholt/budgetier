// Which theme this phone uses, and whether it's light or dark. Saved on the
// phone itself, not in the budget, so two people sharing a budget can each
// keep their own look.
import { useSyncExternalStore } from 'react';

import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

import { themes, themeVars } from './themes';
import type { Mode, ModePref, ThemeId } from './themes';

export type Appearance = { theme: ThemeId; mode: ModePref };

const KEY = 'budgetier.appearance';
// Before themes existed the app was Signal in dark, so that stays the default.
export const defaultAppearance: Appearance = { theme: 'signal', mode: 'dark' };

export function readAppearance(): Appearance {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Appearance> | null;
    const theme = raw?.theme && raw.theme in themes ? raw.theme : defaultAppearance.theme;
    const mode = raw?.mode === 'light' || raw?.mode === 'dark' || raw?.mode === 'system' ? raw.mode : defaultAppearance.mode;
    return { theme, mode };
  } catch {
    return defaultAppearance;
  }
}

const darkQuery = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function resolveMode(pref: ModePref): Mode {
  if (pref !== 'system') return pref;
  return darkQuery()?.matches === false ? 'light' : 'dark';
}

export type ResolvedAppearance = { theme: ThemeId; mode: Mode; pref: ModePref };

let current: ResolvedAppearance = { ...defaultAppearance, pref: defaultAppearance.mode, mode: 'dark' };
const listeners = new Set<() => void>();

function apply(next: Appearance) {
  const theme = themes[next.theme];
  const mode = resolveMode(next.mode);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(themeVars(theme, mode))) {
    root.style.setProperty(name, value);
  }
  root.dataset.look = theme.id;
  root.dataset.shape = theme.shape;
  root.dataset.mode = mode;
  root.style.colorScheme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.colors[mode].night);
  if (Capacitor.isNativePlatform()) {
    // Clock and battery icons: dark on a light app, light on a dark one.
    SystemBars.setStyle({ style: mode === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
  }
  if (current.theme !== theme.id || current.mode !== mode || current.pref !== next.mode) {
    current = { theme: theme.id, mode, pref: next.mode };
    listeners.forEach(listener => listener());
  }
}

let started = false;
// Called once before the first render so the app never flashes the wrong look.
export function startAppearance() {
  apply(readAppearance());
  if (started) return;
  started = true;
  darkQuery()?.addEventListener?.('change', () => apply(readAppearance()));
}

export function setAppearance(next: Partial<Appearance>) {
  const merged = { ...readAppearance(), ...next };
  localStorage.setItem(KEY, JSON.stringify(merged));
  apply(merged);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppearance(): ResolvedAppearance {
  return useSyncExternalStore(subscribe, () => current);
}
