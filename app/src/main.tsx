// Entry point. Mirrors desktop Actual's bootstrap (desktop-client/src/index.tsx)
// so Actual's own redux store, queries and backend connection work unchanged,
// then renders the Signal UI instead of the desktop one.
import './platform/preload';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './theme.css';
import '@actual-app/web/src/i18n';

import React from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';

import { send } from '@actual-app/core/platform/client/connection';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { bindActionCreators } from '@reduxjs/toolkit';

import * as accountsSlice from '@actual-app/web/src/accounts/accountsSlice';
import * as appSlice from '@actual-app/web/src/app/appSlice';
import * as budgetfilesSlice from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import * as modalsSlice from '@actual-app/web/src/modals/modalsSlice';
import * as notificationsSlice from '@actual-app/web/src/notifications/notificationsSlice';
import * as prefsSlice from '@actual-app/web/src/prefs/prefsSlice';
import { configureAppStore } from '@actual-app/web/src/redux/store';
import * as transactionsSlice from '@actual-app/web/src/transactions/transactionsSlice';
import { redo, undo } from '@actual-app/web/src/undo';
import * as usersSlice from '@actual-app/web/src/users/usersSlice';
import { ServerProvider } from '@actual-app/web/src/components/ServerContext';
import { AuthProvider } from '@actual-app/web/src/auth/AuthProvider';

import { App } from './App';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { networkMode: 'always' },
    mutations: { networkMode: 'always' },
  },
});
(window as any).__TANSTACK_QUERY_CLIENT__ = queryClient;

const store = configureAppStore({ queryClient });

const boundActions = bindActionCreators(
  {
    ...accountsSlice.actions,
    ...appSlice.actions,
    ...budgetfilesSlice.actions,
    ...modalsSlice.actions,
    ...notificationsSlice.actions,
    ...prefsSlice.actions,
    ...transactionsSlice.actions,
    ...usersSlice.actions,
  },
  store.dispatch,
);

(window as any).__actionsForMenu = {
  ...boundActions,
  undo,
  redo,
  appFocused: () => send('app-focused'),
  uploadFile: (filename: string, contents: ArrayBuffer) =>
    send('upload-file-web', { filename, contents }),
};
(window as any).$send = send;

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <ServerProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ServerProvider>
      </Provider>
    </QueryClientProvider>
  </React.StrictMode>,
);
