// The web app's phone-like touches: short vibrations where the browser allows
// them, and a swipe in from the left edge that goes back a screen.
import { act, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { DISTANCE, EdgeSwipeBack, backButton } from '../src/ui/EdgeSwipeBack';
import { WEB_PATTERNS, haptic } from '../src/ui/haptics';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

test('taps vibrate in browsers that allow it, and nothing breaks where they do not', () => {
  const vibrate = vi.fn<(pattern: VibratePattern) => boolean>(() => true);
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  haptic('tap');
  haptic('confirm');
  expect(vibrate).toHaveBeenNthCalledWith(1, WEB_PATTERNS.tap);
  expect(vibrate).toHaveBeenNthCalledWith(2, WEB_PATTERNS.confirm);

  Object.defineProperty(navigator, 'vibrate', { value: () => { throw new Error('not allowed'); }, configurable: true });
  expect(() => haptic('tick')).not.toThrow();
  Object.defineProperty(navigator, 'vibrate', { value: undefined, configurable: true });
  expect(() => haptic('tick')).not.toThrow();
});

function touch(type: string, x: number, y = 300) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = [{ clientX: x, clientY: y }];
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : point });
  document.dispatchEvent(event);
  return event;
}

function screenWithBack() {
  const onBack = vi.fn<() => void>();
  const view = render(
    <div className="s-motion">
      <header className="s-header">
        <button type="button" className="s-back" onClick={onBack}>Back</button>
      </header>
      <EdgeSwipeBack enabled />
    </div>,
  );
  return { onBack, view };
}

test('a swipe in from the left edge presses the screen\'s back button', () => {
  const { onBack } = screenWithBack();
  act(() => {
    touch('touchstart', 6);
    touch('touchmove', 30);
    const move = touch('touchmove', 6 + DISTANCE + 10);
    expect(move.defaultPrevented).toBe(true);
    touch('touchend', 0);
  });
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('a short swipe, a scroll, or a swipe from the middle does not go back', () => {
  const { onBack } = screenWithBack();
  act(() => {
    // Too short.
    touch('touchstart', 6);
    touch('touchmove', 40);
    touch('touchend', 0);
    // Mostly up and down: a scroll.
    touch('touchstart', 6, 300);
    touch('touchmove', 12, 200);
    touch('touchmove', 6 + DISTANCE + 10, 100);
    touch('touchend', 0);
    // Starts away from the edge.
    touch('touchstart', 120);
    touch('touchmove', 120 + DISTANCE + 10);
    touch('touchend', 0);
  });
  expect(onBack).not.toHaveBeenCalled();
});

test('there is nothing to swipe back to on a tab, or while a sheet is open', () => {
  render(<div className="s-motion"><header className="s-header"><h1>Budget</h1></header></div>);
  expect(backButton()).toBeNull();
  document.body.innerHTML = '';
  const { onBack } = screenWithBack();
  const sheet = document.createElement('div');
  sheet.setAttribute('role', 'dialog');
  document.body.appendChild(sheet);
  expect(backButton()).toBeNull();
  act(() => {
    touch('touchstart', 6);
    touch('touchmove', 6 + DISTANCE + 10);
    touch('touchend', 0);
  });
  expect(onBack).not.toHaveBeenCalled();
});
