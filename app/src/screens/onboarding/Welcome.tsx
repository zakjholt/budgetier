// The first screen of a new install: three equal ways to start. A budget on
// this device opens straight away (on the phone apps, saved as a file in the
// app's own folder, or a folder they pick); a server goes on to its address;
// the demo opens a sample budget.
import { useState } from 'react';

import { Capacitor } from '@capacitor/core';
import { useTranslation } from 'react-i18next';

import { loggedIn } from '@actual-app/web/src/users/usersSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { canPickFolder } from '../../storage/nativeFolder';
import { useBudgetHomeActions, useDriveAvailable } from '../../storage/useBudgetHome';
import { useShowError } from '../../ui/errors';
import { Icon, type IconName } from '../../ui/icons';
import { Spinner } from '../../ui/kit';

import { Brand, ServerExplainer, useStartDemo, useStartLocal } from './ServerSetup';

function Door({
  icon,
  title,
  text,
  busy,
  disabled,
  onClick,
  testId,
}: {
  icon: IconName;
  title: string;
  text: string;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button type="button" className="s-door" onClick={onClick} disabled={disabled} aria-busy={busy || undefined} data-testid={testId}>
      <span className="s-door-icon">
        <Icon name={icon} size={20} />
      </span>
      <span className="s-door-text">
        <span className="s-door-title">{title}</span>
        <span className="s-door-sub">{text}</span>
      </span>
      <span className="s-door-go">{busy ? <Spinner size={16} /> : <Icon name="chevronRight" size={16} />}</span>
    </button>
  );
}

export function Welcome({ onServer, onLocalStarted }: { onServer: () => void; onLocalStarted: () => void }) {
  const { t } = useTranslation();
  const startLocal = useStartLocal();
  const startDemo = useStartDemo();
  const dispatch = useDispatch();
  const showError = useShowError();
  const homes = useBudgetHomeActions();
  const folders = canPickFolder();
  const drive = useDriveAvailable();
  const [busy, setBusy] = useState<null | 'local' | 'demo' | 'folder' | 'open-folder' | 'drive' | 'open-drive'>(null);
  const [explain, setExplain] = useState(false);

  async function onLocal() {
    setBusy('local');
    if (!folders) {
      // Tell the budget list to make a budget before it shows, so this opens
      // straight into a new budget.
      onLocalStarted();
      await startLocal();
      return;
    }
    try {
      const { existing } = await homes.startOnDevice();
      // Budgets already in the app's folder, as after the app's storage was
      // cleared: show them rather than starting a new one.
      if (!existing) onLocalStarted();
      await dispatch(loggedIn());
    } catch (e) {
      showError(t('Your budget couldn’t be set up on this device.'), e);
      setBusy(null);
    }
  }

  // A budget kept in a folder they pick: backed up, and other phones can
  // open it from the same folder.
  async function onFolder() {
    setBusy('folder');
    try {
      const folder = await homes.startInFolder();
      if (!folder) return;
      onLocalStarted();
      await dispatch(loggedIn());
    } catch (e) {
      showError(t('That folder can’t be used.'), e);
    } finally {
      setBusy(null);
    }
  }

  // A budget already in a folder: from another phone, or this one after the
  // app was removed or its storage cleared.
  async function onOpenFolder() {
    setBusy('open-folder');
    try {
      const folder = await homes.openFromFolder();
      if (!folder) return;
      await dispatch(loggedIn());
    } catch (e) {
      showError(t('That folder can’t be used.'), e);
    } finally {
      setBusy(null);
    }
  }

  // Budgets kept in Google Drive: on any phone or the web, signed in to the same Google account.
  async function onDrive(open: boolean) {
    setBusy(open ? 'open-drive' : 'drive');
    try {
      const ok = open ? await homes.openFromDrive() : await homes.startInDrive();
      if (!ok) return;
      if (!open) onLocalStarted();
      await dispatch(loggedIn());
    } catch (e) {
      showError(t('Google Drive couldn’t be used.'), e);
    } finally {
      setBusy(null);
    }
  }

  async function onDemo() {
    setBusy('demo');
    await startDemo();
  }

  return (
    <div className="s-onboard" data-testid="welcome">
      <Brand />
      <h2>{t('Where should your budget live?')}</h2>
      <p>{t('Pick one to start.')}</p>
      <div className="s-stack">
        <Door
          icon="device"
          title={t('On this device')}
          text={
            !folders
              ? t('Start now, nothing to set up. Your budget stays in this browser and isn’t backed up anywhere else.')
              : Capacitor.getPlatform() === 'ios'
                ? t('Start now, nothing to set up. Saved as a file on this iPhone, which iOS keeps when space is low and includes in your backups.')
                : t('Start now, nothing to set up. Saved as a file in Budgetier on this phone. You can add a folder as a backup later.')
          }
          busy={busy === 'local'}
          disabled={busy != null}
          onClick={() => void onLocal()}
          testId="start-local"
        />
        <Door
          icon="server"
          title={t('On my Actual server')}
          text={t('Stays in sync with desktop Actual and your other devices. You’ll need your server’s address.')}
          disabled={busy != null}
          onClick={onServer}
          testId="start-server"
        />
        <Door
          icon="eye"
          title={t('Try the demo')}
          text={t('A sample budget with a few months of spending to explore. It stays apart from your own budgets.')}
          busy={busy === 'demo'}
          disabled={busy != null}
          onClick={() => void onDemo()}
          testId="start-demo"
        />
      </div>
      {folders && (
        <>
          <button
            type="button"
            className="s-btn s-btn-ghost s-btn-block"
            onClick={() => void onFolder()}
            disabled={busy != null}
            data-testid="start-folder"
          >
            {busy === 'folder' ? <Spinner size={14} /> : null}
            {Capacitor.getPlatform() === 'ios'
              ? t('Or keep it in a folder you pick, such as iCloud Drive')
              : t('Or keep it in a folder you pick')}
          </button>
          <button
            type="button"
            className="s-btn s-btn-ghost s-btn-block"
            onClick={() => void onOpenFolder()}
            disabled={busy != null}
            data-testid="open-folder"
          >
            {busy === 'open-folder' ? <Spinner size={14} /> : null}
            {t('Open a budget from a folder')}
          </button>
        </>
      )}
      {drive && (
        <>
          <button
            type="button"
            className="s-btn s-btn-ghost s-btn-block"
            onClick={() => void onDrive(false)}
            disabled={busy != null}
            data-testid="start-drive"
          >
            {busy === 'drive' ? <Spinner size={14} /> : null}
            {t('Or keep it in Google Drive')}
          </button>
          <button
            type="button"
            className="s-btn s-btn-ghost s-btn-block"
            onClick={() => void onDrive(true)}
            disabled={busy != null}
            data-testid="open-drive"
          >
            {busy === 'open-drive' ? <Spinner size={14} /> : null}
            {t('Open a budget from Google Drive')}
          </button>
        </>
      )}
      <div className="s-spacer" />
      <ServerExplainer open={explain} onToggle={() => setExplain(o => !o)} />
    </div>
  );
}
