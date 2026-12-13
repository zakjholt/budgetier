import React, { useEffect, useRef, useState } from 'react';

import { init as initConnection, send } from '@actual-app/core/platform/client/connection';

import { loadGlobalPrefs } from '@actual-app/web/src/prefs/prefsSlice';
import { loadBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useDispatch } from '@actual-app/web/src/redux';

export function App() {
  const dispatch = useDispatch();
  const [status, setStatus] = useState('Starting…');
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      await initConnection();
      setStatus('Connected to engine');
      await dispatch(loadGlobalPrefs());
      const id = await send('get-last-opened-backup');
      if (id) await dispatch(loadBudget({ id }));
      setStatus('Ready');
    })().catch(e => setStatus('Error: ' + e.message));
  }, [dispatch]);
  return <div data-testid="status">{status}</div>;
}
