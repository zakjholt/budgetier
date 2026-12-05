import { useEffect, useState } from 'react';

export const THEMES = [
  { id: 'jars', name: 'Jars', description: 'Calm and natural', bg: '#f5f1e8', swatch: ['#6e9a63', '#5e8faa', '#b07e17', '#a27552'], ink: '#1f3a2e' },
  { id: 'chunky', name: 'Chunky', description: 'Bold and bright', bg: '#fff6e0', swatch: ['#5fd3ae', '#7fb0ff', '#ffd84d', '#ff9ec4'], ink: '#111111' },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

const KEY = 'budgetier-theme';

export function currentTheme(): ThemeId {
  const t = document.documentElement.dataset.theme;
  return THEMES.some((x) => x.id === t) ? (t as ThemeId) : 'jars';
}

/** Applies a theme and remembers it on this device. */
export function applyTheme(id: ThemeId) {
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0];
  document.documentElement.dataset.theme = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.bg);
  try {
    localStorage.setItem(KEY, theme.id);
  } catch {
    /* storage can be unavailable (private mode); the theme still applies for this visit */
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<ThemeId>(currentTheme);
  useEffect(() => applyTheme(theme), [theme]);
  return [theme, setTheme] as const;
}
