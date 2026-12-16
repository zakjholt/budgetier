// Keyboard drag and drop for react-aria lists: the same drag a keyboard or
// screen reader user makes (a finger uses press and hold).
import userEvent from '@testing-library/user-event';

import { act, screen, waitFor } from './render';

const T = { timeout: 30000 };
const user = userEvent.setup({ pointerEventsCheck: 0 });

// Pick up a row by its grip, move the drop target with the arrow keys, drop.
export async function pickUp(name: string) {
  // The list can still be loading or re-rendering when a test reaches for it.
  const grip = await screen.findByRole('button', { name: `Drag ${name}` }, T);
  await waitFor(() => {
    act(() => grip.focus());
    expect(document.activeElement).toBe(grip);
  }, T);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(document.querySelectorAll('[aria-roledescription="drop indicator"]').length).toBeGreaterThan(0), T);
}

// Move the drop target with the arrow keys until it is the named indicator.
export async function dropAt(label: string) {
  for (let i = 0; i < 12 && document.activeElement?.getAttribute('aria-label') !== label; i++) {
    await user.keyboard('{ArrowDown}');
  }
  expect(document.activeElement?.getAttribute('aria-label')).toBe(label);
  await user.keyboard('{Enter}');
  await dragEnded();
}

export async function keyboardDrag(name: string, steps: number) {
  await pickUp(name);
  for (let i = 0; i < steps; i++) await user.keyboard('{ArrowDown}');
  await user.keyboard('{Enter}');
  await dragEnded();
}

// react-aria finishes a keyboard drag after the drop settles; a new drag
// can't start before then.
export async function dragEnded() {
  await waitFor(() => expect(document.querySelectorAll('[aria-roledescription="drop indicator"]')).toHaveLength(0), T);
}

