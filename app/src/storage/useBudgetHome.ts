// The app's hooks for where a budget lives (budgetHome.ts), keeping
// Actual's server context and budget list up to date after each change.
import { useCallback, useEffect, useRef, useState } from 'react';

import { send } from '@actual-app/core/platform/client/connection';

import { loadAllFiles, loadBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useServerURL, useSetServerURL } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { removeNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { loadPrefs } from '@actual-app/web/src/prefs/prefsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { appHomeDeps } from './appHome';
import * as home from './budgetHome';
import { driveAvailable } from './driveAuth';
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

/**
 * On the phone apps, each budget that opens and lives only in the app's
 * browser storage is saved to the app's own folder, once (keepOnDevice).
 */
export function useKeepOnDevice(budgetId: string | null | undefined, cloudFileId: string | null | undefined) {
  const dispatch = useDispatch();
  const setServerURL = useSetServerURL();
  const tried = useRef(new Set<string>());
  useEffect(() => {
    if (!budgetId || cloudFileId || tried.current.has(budgetId)) return;
    const deps = appHomeDeps();
    if (!deps.hasDeviceFolder) return;
    tried.current.add(budgetId);
    void home
      .keepOnDevice(deps, { cloudFileId })
      .then(async saved => {
        if (!saved) return;
        const url = (await send('get-server-url')) as string | null;
        if (url) await setServerURL(url, { validate: false });
        await dispatch(loadPrefs());
        // The budget now syncs, so Actual's offer to register it is out of date.
        dispatch(removeNotification({ id: 'register-file' }));
      })
      // Tried again the next time the budget opens.
      .catch(() => tried.current.delete(budgetId));
  }, [budgetId, cloudFileId, dispatch, setServerURL]);
}

/** Whether this build can keep budgets in Google Drive here (a Google client is set up). */
export function useDriveAvailable() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    void driveAvailable().then(a => live && setAvailable(a), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  return available;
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
    copyIntoDrive: async (budget: { id: string; name: string }, label: string) => {
      const id = await home.copyIntoDrive(appHomeDeps(), budget, { label });
      await refreshServer();
      await open(id);
      return id;
    },
    startInDrive: async () => {
      const started = await home.startInDrive(appHomeDeps());
      if (started) await refreshServer();
      return started;
    },
    openFromDrive: async () => {
      const opened = await home.openFromDrive(appHomeDeps());
      if (opened) {
        await refreshServer();
        await dispatch(loadAllFiles());
      }
      return opened;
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
    startOnDevice: async () => {
      const started = await home.startOnDevice(appHomeDeps());
      await refreshServer();
      return started;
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
