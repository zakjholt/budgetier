// Everything before a budget is open: choosing a server, signing in, and
// picking, creating or importing a budget file. Same steps and engine calls as
// desktop Actual's manager screens.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes, useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as Platform from '@actual-app/core/shared/platform';

import { setAppState } from '@actual-app/web/src/app/appSlice';
import { createBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import { loggedIn } from '@actual-app/web/src/users/usersSlice';

import { LOCAL_SERVER_URL } from '../../storage/router';
import { Loading } from '../../ui/kit';

import { BudgetFiles } from './BudgetFiles';
import { Bootstrap, Login } from './SignIn';
import { ServerSetup } from './ServerSetup';
import { Welcome } from './Welcome';

function OpenIdCallback() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const handled = useRef<string | null>(null);
  // The token comes back in the query: on the web as /openid-cb?token=…, and
  // in the phone app as #/openid-cb?token=… from the actualbudget:// link.
  // It is stored once, then the app leaves this page for the budget list.
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token') ??
      new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('token');
    if (!token || handled.current === token) return;
    handled.current = token;
    void (async () => {
      await send('subscribe-set-token', { token });
      await dispatch(loggedIn());
      if (window.location.search) {
        window.history.replaceState(null, '', window.location.pathname.replace(/\/openid-cb\/?$/, '/') + '#/');
      }
      void navigate('/', { replace: true });
    })();
  });
  return <Loading text="Signing in…" />;
}

// Decides between the welcome screen, server setup, first-time password and
// sign-in, like desktop Actual's useBootstrapped, but without a same-origin
// server: a phone app always asks for the server address.
function SignedOut({ onFirstRun }: { onFirstRun: () => void }) {
  const serverURL = useServerURL();
  const dispatch = useDispatch();
  const [state, setState] = useState<
    | { step: 'checking' }
    | { step: 'welcome' }
    | { step: 'server' }
    | { step: 'bootstrap' }
    | { step: 'login' }
  >({ step: 'checking' });
  const [changingServer, setChangingServer] = useState(false);

  const check = useCallback(async () => {
    const url = await send('get-server-url');
    if (!url) {
      setState({ step: 'welcome' });
      return;
    }
    // Budgets in a folder, with no Actual server: this app is the server,
    // and signing in to it needs nothing from the person.
    if (url === LOCAL_SERVER_URL) {
      await send('subscribe-sign-in', { password: 'local', loginMethod: 'password' } as never);
      await dispatch(loggedIn());
      return;
    }
    const result = await send('subscribe-needs-bootstrap', { url });
    if ('error' in result || !result.hasServer) {
      setState({ step: 'server' });
    } else if (!result.bootstrapped) {
      setState({ step: 'bootstrap' });
    } else {
      setState({ step: 'login' });
    }
  }, [dispatch]);

  useEffect(() => {
    void check();
  }, [check, serverURL]);

  if (state.step === 'welcome' && !changingServer) {
    return <Welcome onServer={() => setChangingServer(true)} onLocalStarted={onFirstRun} />;
  }
  if (changingServer || state.step === 'server') {
    return (
      <ServerSetup
        onCancel={() => {
          setChangingServer(false);
          setState({ step: 'welcome' });
        }}
        onDone={() => {
          setChangingServer(false);
          void check();
        }}
      />
    );
  }
  if (state.step === 'checking') return <Loading />;
  if (state.step === 'bootstrap') {
    return <Bootstrap onChangeServer={() => setChangingServer(true)} onDone={check} onBootstrapped={onFirstRun} />;
  }
  return <Login onChangeServer={() => setChangingServer(true)} />;
}

export function Onboarding() {
  const dispatch = useDispatch();
  const { t } = useTranslation();
  const files = useSelector(state => state.budgetfiles.allFiles);
  const userData = useSelector(state => state.user.data);
  const initialized = useSelector(state => state.app.managerHasInitialized);
  const loadingText = useSelector(state => state.app.loadingText);
  const [creatingDemo, setCreatingDemo] = useState(false);
  // Set when someone has just started on this phone or set up a new server:
  // the budget list then makes their first budget and opens it.
  const [firstRun, setFirstRun] = useState(false);

  useEffect(() => {
    async function run() {
      await dispatch(loggedIn());
      dispatch(setAppState({ managerHasInitialized: true }));
    }
    void run();
  }, [dispatch]);

  // A web return from OpenID lands on /openid-cb outside the hash router.
  const isOpenIdReturn = window.location.pathname.replace(/\/+$/, '').endsWith('/openid-cb');

  if (!initialized || loadingText != null || creatingDemo) {
    return <Loading text={loadingText ?? (creatingDemo ? t('Making a demo budget…') : undefined)} />;
  }
  if (isOpenIdReturn) {
    return <OpenIdCallback />;
  }

  return (
    <Routes>
      <Route path="/openid-cb" element={<OpenIdCallback />} />
      <Route
        path="/*"
        element={
          userData && files ? (
            <BudgetFiles
              firstRun={firstRun}
              onFirstRunDone={() => setFirstRun(false)}
              onDemo={async () => {
                setCreatingDemo(true);
                await dispatch(createBudget({ demoMode: true }));
                setCreatingDemo(false);
              }}
            />
          ) : userData && !files ? (
            <Loading />
          ) : (
            <SignedOut onFirstRun={() => setFirstRun(true)} />
          )
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export const isNativeApp = Platform.isNativeMobileApp;
