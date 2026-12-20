// Line icons on a 24px grid. Stroke weight comes from the theme (--icon-stroke).
import type { SVGProps } from 'react';

const paths = {
  budget: 'M4 5h16v14H4z M4 10h16 M9 10v9',
  ask: 'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z M18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z',
  accounts: 'M3 9l9-5 9 5 M5 9v9 M19 9v9 M9.5 9v9 M14.5 9v9 M3 20h18',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  reports: 'M4 20V10 M10 20V4 M16 20v-7 M21 20H3',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  chevronLeft: 'M15 5l-7 7 7 7',
  chevronRight: 'M9 5l7 7-7 7',
  chevronDown: 'M5 9l7 7 7-7',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14z M20 20l-4-4',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12 M18 6L6 18',
  sliders: 'M4 7h10 M18 7h2 M14 4v6 M4 17h4 M12 17h8 M8 14v6',
  calendar: 'M4 6h16v14H4z M4 10h16 M8 3v5 M16 3v5',
  repeat: 'M4 9h13l-3-3 M20 15H7l3 3',
  tag: 'M3 12V4h8l9 9-8 8z M7.5 7.5h.01',
  transfer: 'M7 7h13 M17 4l3 3-3 3 M17 17H4 M7 14l-3 3 3 3',
  split: 'M12 4v6 M12 10l-6 10 M12 10l6 10',
  note: 'M5 4h14v16H5z M9 9h6 M9 13h6 M9 17h3',
  sync: 'M20 11a8 8 0 0 0-14-4.5L4 9 M4 4v5h5 M4 13a8 8 0 0 0 14 4.5L20 15 M20 20v-5h-5',
  settings:
    'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z M19 12l2-1-1-3-2.3.3-1.5-1.6.3-2.2-3-1-1 2h-1.6l-1-2-3 1 .3 2.2L6.3 8.3 4 8l-1 3 2 1v1.6l-2 1 1 3 2.3-.3 1.5 1.6-.3 2.2 3 1 1-2h1.6l1 2 3-1-.3-2.2 1.5-1.6L20 16l1-3-2-1z',
  lock: 'M6 11h12v9H6z M9 11V8a3 3 0 0 1 6 0v3',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
  eyeOff: 'M3 3l18 18 M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.6 M6.6 6.6C3.8 8.5 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 5.4-1.6',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  edit: 'M4 20h4L20 8l-4-4L4 16z',
  rules: 'M4 6h10 M4 12h16 M4 18h7 M18 4v4 M16 6h4',
  payee: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M4 20c1-4 4-6 8-6s7 2 8 6',
  home: 'M3 11.5 12 4l9 7.5M5.5 9.5V20h4.5v-6h4v6h4.5V9.5',
  bank: 'M3 9l9-5 9 5 M5 9v9 M19 9v9 M9.5 9v9 M14.5 9v9 M3 20h18',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4',
  logout: 'M15 4h4v16h-4 M10 8l-4 4 4 4 M6 12h10',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  history: 'M3 12a9 9 0 1 0 3-6.7 M3 4v5h5 M12 7v5l3 2',
  redo: 'M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 11v5 M12 8h.01',
  alert: 'M12 3l10 18H2z M12 10v5 M12 18h.01',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  reconcile: 'M5 12.5l4.5 4.5L19 7.5 M4 4h16v16H4z',
  server: 'M4 4h16v6H4z M4 14h16v6H4z M8 7h.01 M8 17h.01',
  key: 'M8 14a4 4 0 1 0 0-8a4 4 0 1 0 0 8z M11 11l9 9 M16 16l2-2 M18 18l2-2',
  dashboard: 'M4 4h7v7H4z M13 4h7v4h-7z M13 10h7v10h-7z M4 13h7v7H4z',
  cloud: 'M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1 0 8z',
  device: 'M7 3h10v18H7z M11 18h2',
  menu: 'M4 7h16 M4 12h16 M4 17h16',
  grip: 'M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01',
  arrowUp: 'M12 19V5 M6 11l6-6 6 6',
  arrowDown: 'M12 5v14 M6 13l6 6 6-6',
  copy: 'M8 8h12v12H8z M4 16V4h12',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1 M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4z M10 21h4',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4z M12 10a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z',
  receipt: 'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z M9 8h6 M9 12h6 M9 16h3',
  mail: 'M3 6h18v12H3z M3 7l9 6 9-6',
  palette: 'M12 3a9 9 0 1 0 0 18c1 0 1.6-.7 1.6-1.6 0-.9-.7-1.4-.7-2.3 0-.9.7-1.6 1.6-1.6H17a4 4 0 0 0 4-4C21 6.9 17 3 12 3z M7.5 11.5h.01 M10 7.5h.01 M15 8h.01',
  user: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M4 20c1-4 4-6 8-6s7 2 8 6',
  flask: 'M9 3h6 M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3 M7.5 15h9',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M3 12h18 M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9 M12 3c-2.5 2.5-3.8 5.5-3.8 9s1.3 6.5 3.8 9',
  wrench: 'M14.5 5.5a4 4 0 0 0 4.9 4.9L21 12l-9 9-3-3 9-9-1.6-1.6a4 4 0 0 0-1.9-1.9z',
  target: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10z M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z',
} as const;

export type IconName = keyof typeof paths;

export function Icon({
  name,
  size = 20,
  style,
  ...props
}: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === 'more' ? 3 : 1.6}
      // The theme sets how heavy lines are; the dots of "more" stay bold.
      style={name === 'more' ? style : { strokeWidth: 'var(--icon-stroke, 1.6)', ...style }}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d={paths[name]} />
    </svg>
  );
}
