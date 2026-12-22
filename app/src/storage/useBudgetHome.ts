// The app's hooks for where a budget lives (budgetHome.ts), keeping
// Actual's server context and budget list up to date after each change.
import { useCallback, useEffect, useState } from 'react';

import { send } from '@actual-app/core/platform/client/connection';

import { loadAllFiles, loadBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useServerURL, useSetServerURL } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useDispatch } from '@actual-app/web/src/redux';

import { appHomeDeps } from './appHome';
import * as home from './budgetHome';
import type { BudgetHome } from './budgetHome';
import { isActualServer } from './router';

/** Where the open budget lives, once known. */
export function useBudgetHome(): BudgetHome | null {
  const [cloudFileId] = useMetadataPref('cloudFileId');
  const serverURL = useServerURL();
  const [where, setWhere] = useState<BudgetHome | null>(null);
  useEffect(() => {
    let live = true;
    void home.homeOf(appHomeDeps(), cloudFileId).then(
      w => live && setWhere(w),
      () => live && setWhere(cloudFileId ? (isActualServer(serverURL) ? 'server' : 'phone') : 'phone'),
    );
    return () => {
      live = false;
    };
  }, [cloudFileId, serverURL]);
  return where;
}

/** Whether the app is connected to a real Actual server (not just its own, for folders). */
export function useHasActualServer() {
  return isActualServer(useServerURL());
}

export function useBudgetHomeActions() {
  const dispatch = useDispatch();
  const setServerURL = useSetServerURL();

  // Actual's server context reads the address once; tell it when it changes.
  const refreshServer = useCallback(async () => {
    const url = (await send('get-server-url')) as string | null;
    if (url) await setServerURL(url, { validate: false });
  }, [setServerURL]);

  const open = useCallback(
    async (id: string | null) => {
      await dispatch(loadAllFiles());
      if (id) await dispatch(loadBudget({ id }));
    },
    [dispatch],
  );

  return {
    copyIntoFolder: async (budget: { id: string; name: string }, label: string) => {
      const id = await home.copyIntoFolder(appHomeDeps(), budget, { label });
      await refreshServer();
      await open(id);
      return id;
    },
    copyToPhone: async (budget: { id: string; name: string }, label: string) => {
      const id = await home.copyToPhone(appHomeDeps(), budget, { label });
      await open(id);
      return id;
    },
    copyToServer: async (budget: { id: string; name: string }, label: string) => {
      const id = await home.copyToServer(appHomeDeps(), budget, { label });
      await open(id);
      return id;
    },
    startInFolder: async () => {
      const folder = await home.startInFolder(appHomeDeps());
      if (folder) await refreshServer();
      return folder;
    },
    openFromFolder: async () => {
      const folder = await home.openFromFolder(appHomeDeps());
      if (folder) {
        await refreshServer();
        await dispatch(loadAllFiles());
      }
      return folder;
    },
    pickAnotherFolder: async () => {
      const folder = await home.connectFolder(appHomeDeps(), { pickAnother: true });
      if (folder) await dispatch(loadAllFiles());
      return folder;
    },
  };
}
