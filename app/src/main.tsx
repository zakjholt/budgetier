// Entry point: start Actual's engine in a web worker, then render Signal.
import './platform/preload';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/600.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import './theme.css';
import './signal.css';
import './theme/fonts/fonts.css';
import './theme/cards.css';
import './theme/looks.css';
import '@actual-app/web/src/i18n';

import React from 'react';
import { Capacitor } from '@capacitor/core';
import { createRoot } from 'react-dom/client';

import { handOffToApp } from './assistant/returnPage';
import { watchShortViewport } from './platform/shortViewport';
import { createSignal, Root } from './Root';
import { startAppearance } from './theme/appearance';

// Set the chosen theme's values before anything draws.
startAppearance();

// iPhone Home Screen web app: don't add the home indicator's space twice
// when iOS opens the page short of the screen's bottom edge.
watchShortViewport();

const signal = createSignal();

// iPhones only show :active styles (the press feedback) once the page
// listens for touches.
document.addEventListener('touchstart', () => undefined, { passive: true });

// The web app (served by the self-hosted helper) opens from the copy kept on
// the device, and looks for a new build in the background each time it comes
// back to the front. The phone apps don't need this.
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker
    .register('./sw.js')
    .then(registration => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') registration.update().catch(() => undefined);
      });
    })
    .catch(() => undefined);
}

// The phone apps' OpenRouter sign-in comes back through this page; it hands
// the code on to the app and the web app doesn't start.
const root = document.getElementById('root')!;
if (!handOffToApp(root)) {
  createRoot(root).render(
    <React.StrictMode>
      <Root signal={signal} />
    </React.StrictMode>,
  );
}
