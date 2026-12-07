const PATHS: Record<string, string> = {
  jar: 'M8 3h8v3H8z M6 7h12v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z',
  list: 'M4 7h16M4 12h16M4 17h10',
  bars: 'M4 6h16 M4 12h10 M4 18h13',
  plus: 'M12 5v14M5 12h14',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6',
  card: 'M3 6h18v13H3z M3 10h18',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M20 20l-3.5-3.5',
  back: 'M10 6l-6 6 6 6 M4 12h16',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 5v6h-6',
  close: 'M6 6l12 12M18 6L6 18',
  split: 'M6 4v6a4 4 0 0 0 4 4h8 M14 10l4 4-4 4 M6 20v-2',
  chevron: 'M6 9l6 6 6-6',
  sliders: 'M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M20 18h0 M16 4v4 M10 10v4 M18 16v4',
};

export function Icon({ name, size = 22 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
