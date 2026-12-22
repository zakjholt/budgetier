// The budget file list (desktop Actual's BudgetFileSelection): open, download,
// create, import, delete and duplicate budgets.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { File } from '@actual-app/core/types/file';

import {
  createBudget,
  downloadBudget,
  loadAllFiles,
  loadBudget,
} from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { saveSyncedPrefs } from '@actual-app/web/src/prefs/prefsSlice';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import { getUserData, signOut } from '@actual-app/web/src/users/usersSlice';

import { canPickFolder } from '../../storage/nativeFolder';
import { isActualServer } from '../../storage/router';
import { useBudgetHomeActions, useDriveAvailable } from '../../storage/useBudgetHome';
import { useShowError } from '../../ui/errors';
import { Icon } from '../../ui/icons';
import { Button, Empty, IconButton, Label, Loading } from '../../ui/kit';
import { ActionSheet } from '../../ui/Sheet';

import { phoneLocale, regionPrefs } from './regionFormat';
import { Brand, ServerSetup } from './ServerSetup';

// A new budget writes amounts and dates the way this phone's region does.
async function startInRegion(dispatch: ReturnType<typeof useDispatch>) {
  const prefs = regionPrefs(phoneLocale());
  if (!Object.keys(prefs).length) return;
  try {
    await dispatch(saveSyncedPrefs({ prefs }));
  } catch {
    // The budget still works in Actual's default format, changeable in Settings.
  }
}

function describe(file: File, t: (s: string) => string, inFolder: boolean) {
  switch (file.state) {
    case 'remote':
      return inFolder ? t('In your folder, not on this device yet') : t('On the server, not on this device yet');
    case 'synced':
      return t('Synced');
    case 'detached':
      return t('Local copy, no longer linked to the server');
    case 'broken':
      return t('Sync problem: this file is out of step with the server');
    case 'unknown':
      return t('On the server, state unknown while offline');
    default:
      return t('On this device only');
  }
}

function fileIcon(file: File) {
  return file.state === 'local' || file.state === 'detached' ? 'device' : 'cloud';
}

export function BudgetFiles({
  onDemo,
  firstRun = false,
  onFirstRunDone,
}: {
  onDemo: () => void;
  /** Someone has just started: make their first budget if there is none. */
  firstRun?: boolean;
  onFirstRunDone?: () => void;
}) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const files = useSelector(state => state.budgetfiles.allFiles) ?? [];
  const userData = useSelector(state => state.user.data);
  const serverURL = useServerURL();
  const hasServer = isActualServer(serverURL);
  const homes = useBudgetHomeActions();
  const showError = useShowError();
  const folders = canPickFolder();
  const drive = useDriveAvailable();
  const [openingDrive, setOpeningDrive] = useState(false);
  const [openingFolder, setOpeningFolder] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [changingServer, setChangingServer] = useState(false);
  const [menuFile, setMenuFile] = useState<File | null>(null);
  const remoteFiles = useSelector(state => state.budgetfiles.remoteFiles);

  // Refresh the list when it shows and when the app comes back to the front,
  // as desktop Actual does on its file list. If the server's list did not
  // come back (the phone can still be bringing its network up just after
  // the app starts), try again a few times.
  useEffect(() => {
    const refresh = () => {
      void dispatch(getUserData());
      void dispatch(loadAllFiles());
    };
    refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [dispatch]);

  const missingRemote = !!serverURL && remoteFiles == null;
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (!missingRemote || retries >= 4) return;
    const timer = setTimeout(() => {
      void dispatch(getUserData());
      void dispatch(loadAllFiles());
      setRetries(r => r + 1);
    }, 1500 * (retries + 1));
    return () => clearTimeout(timer);
  }, [missingRemote, retries, dispatch]);

  const visible = files.filter(f => !('deleted' in f && (f as { deleted?: boolean }).deleted));

  // A first run makes the budget for you, but only once the list is known
  // to be empty: with a server, after the server's own list has come back,
  // so a budget that is already there never gets a second one beside it.
  const listKnown = !serverURL || remoteFiles != null;
  const autoCreated = useRef(false);
  const [autoMaking, setAutoMaking] = useState(false);
  useEffect(() => {
    if (!firstRun || autoCreated.current) return;
    if (!listKnown) {
      // The server's list never came back: show the list and leave it to them.
      if (retries >= 4) {
        autoCreated.current = true;
        onFirstRunDone?.();
      }
      return;
    }
    autoCreated.current = true;
    onFirstRunDone?.();
    if (visible.length > 0) return;
    void (async () => {
      setAutoMaking(true);
      try {
        await dispatch(createBudget({}));
        await startInRegion(dispatch);
      } finally {
        setAutoMaking(false);
      }
    })();
  }, [firstRun, listKnown, retries, visible.length, dispatch, onFirstRunDone]);

  if (changingServer) {
    return <ServerSetup alternatives onCancel={() => setChangingServer(false)} onDone={() => setChangingServer(false)} />;
  }
  if ((firstRun && !autoCreated.current) || autoMaking) {
    return <Loading text={t('Making your budget…')} />;
  }

  async function onOpen(file: File) {
    const key = 'id' in file && file.id ? file.id : (file as { cloudFileId: string }).cloudFileId;
    setOpening(key);
    try {
      if (file.state === 'remote') {
        await dispatch(downloadBudget({ cloudFileId: file.cloudFileId }));
      } else {
        await dispatch(loadBudget({ id: file.id }));
      }
    } finally {
      setOpening(null);
    }
  }

  async function onCreate() {
    setCreating(true);
    try {
      await dispatch(createBudget({}));
      await startInRegion(dispatch);
    } finally {
      setCreating(false);
    }
  }

  function onMenu(file: File) {
    setMenuFile(file);
  }

  const canDuplicate = (file: File) => file.state !== 'remote';

  return (
    <div className="s-onboard" data-testid="budget-files">
      <div className="s-row">
        <Brand />
        <div className="s-spacer" />
        <IconButton
          icon="sync"
          label={t('Refresh')}
          onClick={() => {
            void dispatch(getUserData());
            void dispatch(loadAllFiles());
          }}
        />
        <IconButton icon="settings" label={t('File settings')} onClick={() => dispatch(pushModal({ modal: { name: 'files-settings' } }))} />
      </div>
      <h2>{t('Your budgets')}</h2>
      {hasServer ? (
        <p className="s-hint">
          {t('Synced with')} {serverURL}
          {userData && 'displayName' in userData && userData.displayName ? ` · ${userData.displayName}` : ''}
        </p>
      ) : (
        <p className="s-hint">
          {serverURL ? t('No server: budgets stay on this device or in your folder.') : t('No server: budgets stay on this device.')}
        </p>
      )}
      <div className="s-stack">
        {visible.length === 0 && (
          <Empty icon="file" title={t('No budgets yet')}>
            <span>{t('Create a budget, import one from another app, or try the demo.')}</span>
          </Empty>
        )}
        {visible.map(file => {
          const key = 'id' in file && file.id ? file.id : (file as { cloudFileId: string }).cloudFileId;
          return (
            <div key={key} className="s-row" data-testid={`file-${key}`}>
              <button type="button" className="s-filecard" onClick={() => onOpen(file)} disabled={opening != null}>
                <Icon name={fileIcon(file)} size={20} className={file.state === 'broken' ? 't-flare' : 't-dim'} />
                <span className="s-filecard-text">
                  <span className="s-filecard-name">{file.name}</span>
                  <Label>
                    {describe(file, t, !hasServer)}
                    {file.encryptKeyId ? ` · ${file.hasKey ? t('Encrypted') : t('Encrypted, key needed')}` : ''}
                  </Label>
                </span>
                {opening === key ? <span className="s-spinner" style={{ width: 16, height: 16 }} /> : <Icon name="chevronRight" size={16} className="t-dim" />}
              </button>
              <IconButton icon="more" label={t('More for {{name}}', { name: file.name })} onClick={() => onMenu(file)} />
            </div>
          );
        })}
      </div>
      <div className="s-stack">
        <Button variant="primary" icon="plus" block onClick={onCreate} busy={creating}>
          {t('Create a budget')}
        </Button>
        <Button icon="download" block onClick={() => dispatch(pushModal({ modal: { name: 'import' } }))}>
          {t('Import a budget')}
        </Button>
        {folders && (
          <Button
            icon="cloud"
            block
            busy={openingFolder}
            data-testid="files-open-folder"
            onClick={() => {
              setOpeningFolder(true);
              homes
                .openFromFolder()
                .catch(e => showError(t('That folder can’t be used.'), e))
                .finally(() => setOpeningFolder(false));
            }}
          >
            {t('Open a budget from a folder')}
          </Button>
        )}
        {drive && (
          <Button
            icon="cloud"
            block
            busy={openingDrive}
            data-testid="files-open-drive"
            onClick={() => {
              setOpeningDrive(true);
              homes
                .openFromDrive()
                .catch(e => showError(t('Google Drive couldn’t be opened.'), e))
                .finally(() => setOpeningDrive(false));
            }}
          >
            {t('Open a budget from Google Drive')}
          </Button>
        )}
        <Button variant="ghost" block onClick={onDemo}>
          {t('Try the demo budget')}
        </Button>
      </div>
      <div className="s-spacer" />
      <div className="s-stack">
        <Button variant="ghost" block onClick={() => setChangingServer(true)}>
          {hasServer ? t('Change server') : t('Connect to a server')}
        </Button>
        {hasServer && (
          <Button variant="ghost" block onClick={() => void dispatch(signOut())}>
            {t('Sign out')}
          </Button>
        )}
      </div>
      {menuFile && (
        <ActionSheet
          title={menuFile.name}
          testId="file-menu"
          onClose={() => setMenuFile(null)}
          actions={[
            { key: 'open', label: t('Open'), icon: 'file', onSelect: () => void onOpen(menuFile) },
            ...(canDuplicate(menuFile)
              ? [
                  {
                    key: 'duplicate',
                    label: t('Duplicate'),
                    icon: 'copy' as const,
                    onSelect: () =>
                      dispatch(pushModal({ modal: { name: 'duplicate-budget', options: { file: menuFile, managePage: true, loadBudget: 'none' } } })),
                  },
                ]
              : []),
            {
              key: 'delete',
              label: t('Delete'),
              icon: 'trash',
              danger: true,
              onSelect: () => dispatch(pushModal({ modal: { name: 'delete-budget', options: { file: menuFile } } })),
            },
          ]}
        />
      )}
    </div>
  );
}
