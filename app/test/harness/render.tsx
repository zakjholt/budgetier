// Renders the whole Signal app against the in-process Actual backend.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { createSignal, Root } from '../../src/Root';

import { startBackend } from './backend';

export async function renderApp(hash = '#/') {
  await startBackend();
  window.location.hash = hash;
  const signal = createSignal();
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  const utils = render(<Root signal={signal} />);
  return { ...utils, user, signal };
}

export { act, screen, waitFor, within };
