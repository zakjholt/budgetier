// The app shell. Starts Actual's engine connection and opens the last budget
// the same way desktop Actual does (desktop-client/src/components/App.tsx),
// then shows sign-in and budget files, or the budget itself.
import { useEffect, useRef } from 'react';
import { DndProvider } from 'react-dnd';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { ErrorBoundary } from 'react-error-boundary';
import type { FallbackProps } from 'react-error-boundary';
import { HotkeysProvider } from 'react-hotkeys-hook';
import { useTranslation } from 'react-i18next';
import { HashRouter } from 'react-router';

import { init as initConnection, send } from '@actual-app/core/platform/client/connection';
import { useQueryClient } from '@tanstack/react-query';

import { setAppState, sync } from '@actual-app/web/src/app/appSlice';
import { closeBudget, loadBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { BudgetMonthCountProvider } from '@actual-app/web/src/components/budget/BudgetMonthCountContext';
import { AriaRouterProvider } from '@actual-app/web/src/components/common/AriaRouterProvider';
import { Modals } from '@actual-app/web/src/components/Modals';
import { SidebarProvider } from '@actual-app/web/src/components/sidebar/SidebarProvider';
import { handleGlobalEvents } from '@actual-app/web/src/global-events';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useMobileAppUrlOpen } from '@actual-app/web/src/hooks/useMobileAppUrlOpen';
import { useOnVisible } from '@actual-app/web/src/hooks/useOnVisible';
import { SpreadsheetProvider } from '@actual-app/web/src/hooks/useSpreadsheet';
import { setI18NextLanguage } from '@actual-app/web/src/i18n';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { loadGlobalPrefs } from '@actual-app/web/src/prefs/prefsSlice';
import { useDispatch, useSelector, useStore } from '@actual-app/web/src/redux';
import { signOut } from '@actual-app/web/src/users/usersSlice';
import { ExposeNavigate } from '@actual-app/web/src/util/router-tools';

import { Finances } from './screens/Finances';
import { Onboarding } from './screens/onboarding/Onboarding';
import { Brand } from './screens/onboarding/ServerSetup';
import { useKeepOnDevice } from './storage/useBudgetHome';
import { useAppearance } from './theme/appearance';
import { SignalThemeStyle } from './theme/SignalThemeStyle';
import { Toasts } from './ui/Toasts';
import { Button, Loading } from './ui/kit';

function AppInner() {
  const [budgetId] = useMetadataPref('id');
  const [cloudFileId] = useMetadataPref('cloudFileId');
  useMobileAppUrlOpen();
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const userData = useSelector(state => state.user.data);
  const loadingText = useSelector(state => state.app.loadingText);
  useKeepOnDevice(budgetId, cloudFileId);

  useEffect(() => {
    setI18NextLanguage(null);
  }, []);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;

    async function init() {
      dispatch(setAppState({ loadingText: t('Starting…') }));
      await initConnection();
      await dispatch(loadGlobalPrefs());
      const lastBudget = await send('get-last-opened-backup');
      if (lastBudget) {
        dispatch(setAppState({ loadingText: t('Opening your budget…') }));
        await dispatch(loadBudget({ id: lastBudget }));
        const files = await send('get-remote-files');
        if (files) {
          const remoteFile = files.find(f => f.fileId === cloudFileId);
          if (remoteFile && remoteFile.deleted) {
            void dispatch(closeBudget());
          }
        }
      }
    }

    init()
      .catch(error => {
        console.error(error);
        dispatch(
          addNotification({
            notification: { type: 'error', message: t('Budgetier could not start: {{message}}', { message: String(error?.message ?? error) }) },
          }),
        );
      })
      .finally(() => dispatch(setAppState({ loadingText: null })));
  }, [cloudFileId, dispatch, t]);

  useEffect(() => {
    if (userData?.tokenExpired) {
      dispatch(
        addNotification({
          notification: {
            type: 'error',
            id: 'login-expired',
            title: t('Signed out'),
            sticky: true,
            message: t('Your session with the server ended. Sign in again to keep syncing.'),
            button: { title: t('Sign in'), action: () => void dispatch(signOut()) },
          },
        }),
      );
    }
  }, [dispatch, t, userData?.tokenExpired]);

  if (loadingText != null && !budgetId) {
    return <Loading text={loadingText} />;
  }

  return budgetId ? <Finances /> : <Onboarding />;
}

function ErrorFallback({ error, resetErrorBoundary }: FallbackProps) {
  return (
    <div className="s-onboard">
      <Brand />
      <h2>Something went wrong</h2>
      <p>{String((error as Error)?.message ?? error)}</p>
      <div className="s-row">
        <Button variant="primary" onClick={resetErrorBoundary}>
          Try again
        </Button>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    </div>
  );
}

export function App() {
  const store = useStore();
  const queryClient = useQueryClient();
  const dispatch = useDispatch();
  const { mode } = useAppearance();

  useEffect(() => handleGlobalEvents(store, queryClient), [store, queryClient]);

  useOnVisible(async () => {
    await dispatch(sync());
  });

  return (
    <HashRouter>
      <ExposeNavigate />
      <AriaRouterProvider>
        <HotkeysProvider initiallyActiveScopes={['app']}>
          <SpreadsheetProvider>
            <SidebarProvider>
              <BudgetMonthCountProvider>
                <DndProvider backend={HTML5Backend}>
                  <div className="s-app" data-theme={mode}>
                    <SignalThemeStyle />
                    <ErrorBoundary FallbackComponent={ErrorFallback}>
                      <AppInner />
                    </ErrorBoundary>
                    <ErrorBoundary FallbackComponent={ErrorFallback}>
                      <Modals />
                    </ErrorBoundary>
                    <Toasts />
                  </div>
                </DndProvider>
              </BudgetMonthCountProvider>
            </SidebarProvider>
          </SpreadsheetProvider>
        </HotkeysProvider>
      </AriaRouterProvider>
    </HashRouter>
  );
}
