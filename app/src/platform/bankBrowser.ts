// Web pages the app sends people to, opened over the app: a Chrome Custom Tab
// on Android and Safari's view on iPhone (the BankBrowser plugin in mobile/).
// Bank sign-ins end on your server's page that opens actualbudget://localhost;
// that brings the app back, and this closes the page and tells whoever is
// waiting. The web app, or a phone build without the plugin, opens a new tab.
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';

type BankBrowserPlugin = {
  open(options: { url: string }): Promise<void>;
  close(): Promise<void>;
  /** iPhone: Done was tapped on the page (the app never left the front, so no resume). */
  addListener(event: 'browserFinished', listener: () => void): Promise<{ remove: () => Promise<void> }>;
};

const BankBrowser = registerPlugin<BankBrowserPlugin>('BankBrowser');

/** The address your server's "all done" page sends the phone back to. */
export const RETURN_URL = 'actualbudget://localhost';

function hasPlugin() {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BankBrowser');
}

/** Opens a web page over the app where the phone can, else in a new tab. */
export async function openPage(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  if (hasPlugin()) {
    try {
      await BankBrowser.open({ url });
      return;
    } catch {
      // Fall through to the system browser.
    }
  }
  window.open(url, '_blank');
}

/** True for the address your server's "all done" page opens. */
export function isReturnUrl(url: string) {
  return url === RETURN_URL || url.startsWith(`${RETURN_URL}/`) || url.startsWith(`${RETURN_URL}?`);
}

/**
 * Runs `onBack` when the person comes back from a page opened with openPage:
 * the server's return link, the app coming to the front, or (on the web) the
 * tab getting focus again. Returns a function that stops listening.
 */
export function onReturnFromPage(onBack: () => void): () => void {
  if (Capacitor.isNativePlatform()) {
    const handles = [
      CapacitorApp.addListener('appUrlOpen', ({ url }) => {
        if (!isReturnUrl(url)) return;
        if (hasPlugin()) void BankBrowser.close().catch(() => undefined);
        onBack();
      }),
      CapacitorApp.addListener('resume', () => onBack()),
    ];
    if (hasPlugin()) handles.push(BankBrowser.addListener('browserFinished', () => onBack()));
    return () => {
      for (const h of handles) void h.then(handle => handle.remove());
    };
  }
  const onFocus = () => onBack();
  window.addEventListener('focus', onFocus);
  return () => window.removeEventListener('focus', onFocus);
}
