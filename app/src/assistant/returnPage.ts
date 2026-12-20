// The hosted web app's /openrouter-return page. OpenRouter sends a phone's
// browser here after Authorize (it only returns to https addresses); this
// page hands the code on to the phone app through actualbudget://, and shows
// the code too, in case the phone doesn't open the app by itself.
//
// It runs before the web app starts, with no budget and no engine, and keeps
// nothing: the sign-in's other half is in the phone app that started it.
import { NATIVE_CALLBACK, RETURN_PAGE } from './openrouter';

/** The app address for this return, or null when this isn't the return page. */
export function appLinkFor(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!url.pathname.replace(/\/+$/, '').endsWith(`/${RETURN_PAGE}`)) return null;
  const params = new URLSearchParams();
  for (const name of ['code', 'error', 'error_description']) {
    const value = url.searchParams.get(name);
    if (value) params.set(name, value);
  }
  return `${NATIVE_CALLBACK}?${params}`;
}

function el(tag: string, text?: string, attrs: Record<string, string> = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

/** On the return page: show it, open the app, and say so. Returns true when it did. */
export function handOffToApp(root: HTMLElement): boolean {
  if (typeof location === 'undefined') return false;
  const link = appLinkFor(location.href);
  if (!link) return false;
  const code = new URL(location.href).searchParams.get('code');
  root.replaceChildren();
  const page = el('main', undefined, { class: 's-handoff', 'data-testid': 'openrouter-return' });
  page.append(el('h1', code ? 'Back to Budgetier' : 'OpenRouter didn’t connect'));
  page.append(
    el('p', code ? 'Budgetier should open and finish connecting OpenRouter. If it doesn’t, tap Open Budgetier.' : 'Go back to Budgetier and try signing in again.'),
  );
  page.append(el('a', 'Open Budgetier', { href: link, class: 's-btn s-btn-primary', 'data-testid': 'openrouter-return-open' }));
  if (code) {
    page.append(el('p', 'Or copy this code into Budgetier, where it waits under More › Assistant. It works once, for 10 minutes.'));
    page.append(el('code', code, { class: 's-handoff-code', 'data-testid': 'openrouter-return-code' }));
  }
  root.append(page);
  // Leaving this page for the app keeps the code out of the browser's history.
  history.replaceState(null, '', location.pathname);
  location.href = link;
  return true;
}
