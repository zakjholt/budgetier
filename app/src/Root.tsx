// Builds Actual's redux store and query client the way desktop Actual does
// (desktop-client/src/index.tsx), and wraps the Signal app in the providers
// that Actual's data layer expects. Used by main.tsx and by the tests.
import '@actual-app/web/src/i18n';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';

import { send } from '@actual-app/core/platform/client/connection';
import { bindActionCreators } from '@reduxjs/toolkit';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import * as accountsSlice from '@actual-app/web/src/accounts/accountsSlice';
import * as appSlice from '@actual-app/web/src/app/appSlice';
import { AuthProvider } from '@actual-app/web/src/auth/AuthProvider';
import * as budgetfilesSlice from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { ServerProvider } from '@actual-app/web/src/components/ServerContext';
import * as modalsSlice from '@actual-app/web/src/modals/modalsSlice';
import * as notificationsSlice from '@actual-app/web/src/notifications/notificationsSlice';
import * as prefsSlice from '@actual-app/web/src/prefs/prefsSlice';
import { configureAppStore } from '@actual-app/web/src/redux/store';
import * as transactionsSlice from '@actual-app/web/src/transactions/transactionsSlice';
import { redo, undo } from '@actual-app/web/src/undo';
import * as usersSlice from '@actual-app/web/src/users/usersSlice';

import { App } from './App';

export function createSignal() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { networkMode: 'always' },
      mutations: { networkMode: 'always' },
    },
  });
  (window as unknown as Record<string, unknown>).__TANSTACK_QUERY_CLIENT__ = queryClient;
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

  (window as unknown as Record<string, unknown>).__actionsForMenu = {
    ...boundActions,
    undo,
    redo,
    appFocused: () => send('app-focused'),
    uploadFile: (filename: string, contents: ArrayBuffer) =>
      send('upload-file-web', { filename, contents }),
  };
  (window as unknown as Record<string, unknown>).$send = send;

  return { store, queryClient };
}

export type Signal = ReturnType<typeof createSignal>;

export function Root({ signal, children }: { signal: Signal; children?: ReactNode }) {
  return (
    <QueryClientProvider client={signal.queryClient}>
      <Provider store={signal.store}>
        <ServerProvider>
          <AuthProvider>{children ?? <App />}</AuthProvider>
        </ServerProvider>
      </Provider>
    </QueryClientProvider>
  );
}
