// iPhone Home Screen web app: when iOS opens the page short of the screen's
// bottom edge (WebKit bug 313800), bottom bars stop adding the home
// indicator's space a second time. Everywhere else nothing changes.
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { afterEach, expect, test } from 'vitest';

import { viewportShortfall, watchShortViewport } from '../src/platform/shortViewport';

// iPhone 15 Pro: 393 x 852 points, a 59-point status bar.
const iphone = { screenWidth: 393, screenHeight: 852, innerWidth: 393 };

test('a Home Screen web app opened 59 points short counts as short', () => {
  expect(viewportShortfall({ ...iphone, standalone: true, innerHeight: 793 })).toBe(59);
});

test('a Home Screen web app that fills the screen is left alone', () => {
  expect(viewportShortfall({ ...iphone, standalone: true, innerHeight: 852 })).toBe(0);
});

test('Safari, the phone apps and desktop browsers are left alone', () => {
  // Safari's own toolbars make the page shorter, but it isn't standalone.
  expect(viewportShortfall({ ...iphone, standalone: false, innerHeight: 793 })).toBe(0);
  expect(viewportShortfall({ ...iphone, standalone: false, innerHeight: 659 })).toBe(0);
});

test('the keyboard or a split screen is not mistaken for the short page', () => {
  expect(viewportShortfall({ ...iphone, standalone: true, innerHeight: 500 })).toBe(0);
});

test('landscape compares against the screen width', () => {
  const sideways = { screenWidth: 393, screenHeight: 852, innerWidth: 852 };
  expect(viewportShortfall({ ...sideways, standalone: true, innerHeight: 393 })).toBe(0);
  expect(viewportShortfall({ ...sideways, standalone: true, innerHeight: 334 })).toBe(59);
});

function fakeWindow(standalone: boolean, innerHeight: number) {
  const listeners = new Map<string, () => void>();
  const win = {
    document,
    navigator: { standalone },
    screen: { width: 393, height: 852 },
    innerWidth: 393,
    innerHeight,
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  return { win, fire: (name: string) => listeners.get(name)?.() };
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
});

test('the page is marked while it is short and unmarked once it fills the screen', () => {
  const { win, fire } = fakeWindow(true, 793);
  stop = watchShortViewport(win as unknown as Window);
  expect(document.documentElement.dataset.viewport).toBe('short');

  // Rotating and back gives the full height until the next launch.
  win.innerHeight = 852;
  fire('resize');
  expect(document.documentElement.dataset.viewport).toBeUndefined();
});

test('a browser tab is never marked', () => {
  const { win } = fakeWindow(false, 793);
  stop = watchShortViewport(win as unknown as Window);
  expect(document.documentElement.dataset.viewport).toBeUndefined();
});

test('every bottom bar takes its space from --safe-bottom, which the short page sets to 0', () => {
  const src = path.join(__dirname, '../src');
  const theme = readFileSync(path.join(src, 'theme.css'), 'utf8');
  expect(theme).toMatch(/:root\[data-viewport='short'\]\s*\{\s*--safe-bottom:\s*0px;\s*\}/);
  for (const file of ['signal.css', 'theme/cards.css', 'theme/looks.css']) {
    const css = readFileSync(path.join(src, file), 'utf8');
    expect({ file, hasEnv: css.includes('safe-area-inset-bottom') }).toEqual({ file, hasEnv: false });
  }
  // The floating tab bar leaves room once, as a margin, and none inside.
  const cards = readFileSync(path.join(src, 'theme/cards.css'), 'utf8');
  const tabbar = cards.match(/\[data-shape='cards'\] \.s-tabbar \{([^}]*)\}/)?.[1] ?? '';
  expect(tabbar).toContain('margin: 0 12px calc(10px + var(--safe-bottom))');
  expect(tabbar).toContain('padding-bottom: 0');
});

test('in the card themes the header floats as a pill below the status bar', () => {
  const cards = readFileSync(path.join(__dirname, '../src/theme/cards.css'), 'utf8');
  const header = cards.match(/\[data-shape='cards'\] \.s-header \{([^}]*)\}/)?.[1] ?? '';
  // The flat header pads the status bar inside itself; the pill sits below it.
  expect(header).toContain('height: 52px');
  expect(header).toContain('margin: calc(6px + var(--safe-top)) 12px 6px');
  expect(header).toContain('padding: 0 8px');
  expect(header).toContain('border-radius: 999px');
});
