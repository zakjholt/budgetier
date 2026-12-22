// The first screen of a new install: three equal ways to start. A budget on
// this phone opens straight away; a server goes on to its address; the demo
// opens a sample budget.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { loggedIn } from '@actual-app/web/src/users/usersSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { canPickFolder } from '../../storage/nativeFolder';
import { useBudgetHomeActions } from '../../storage/useBudgetHome';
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
  const [busy, setBusy] = useState<null | 'local' | 'demo' | 'folder' | 'open-folder'>(null);
  const [explain, setExplain] = useState(false);

  async function onLocal() {
    setBusy('local');
    // Tell the budget list to make a budget before it shows, so this opens
    // straight into a new budget.
    onLocalStarted();
    await startLocal();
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
          title={t('On this phone')}
          text={t('Start now, nothing to set up. Your budget stays on this phone and isn’t backed up anywhere else.')}
          busy={busy === 'local'}
          disabled={busy != null}
          onClick={() => void onLocal()}
          testId="start-local"
        />
        {folders && (
          <Door
            icon="cloud"
            title={t('In a folder I pick')}
            text={t('Kept in a folder such as iCloud Drive, so it’s backed up and your other phones can open it. No server needed.')}
            busy={busy === 'folder'}
            disabled={busy != null}
            onClick={() => void onFolder()}
            testId="start-folder"
          />
        )}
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
      )}
      <div className="s-spacer" />
      <ServerExplainer open={explain} onToggle={() => setExplain(o => !o)} />
    </div>
  );
}
