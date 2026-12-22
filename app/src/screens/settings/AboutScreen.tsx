// Settings › About and repair: this app's version, the budget's IDs (for help
// or the API), and Actual's three repair tools, last and rare. Each repair
// asks once before it runs and says what it did.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';

import { resetSync } from '@actual-app/web/src/app/appSlice';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';
import { useNavigate } from 'react-router';

import { canPickFolder } from '../../storage/nativeFolder';
import { useShowError } from '../../ui/errors';
import { Button, Header, ListRow, Screen, Section } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

import { repairedCount } from './repair';

type Repair = 'cache' | 'transactions' | 'sync';

export function appVersion(): string {
  return String(import.meta.env.REACT_APP_BUDGETIER_VERSION || '');
}

export function AboutScreen() {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const showError = useShowError();
  const [budgetId] = useMetadataPref('id');
  const [syncId] = useMetadataPref('groupId');
  const [asking, setAsking] = useState<Repair | null>(null);
  const [running, setRunning] = useState(false);
  const version = appVersion();

  const tell = (message: string) => dispatch(addNotification({ notification: { type: 'message', message } }));
  const copy = (value: string) => {
    void navigator.clipboard?.writeText(value).then(() => tell(t('Copied')), () => undefined);
  };

  const repairs: Record<Repair, { title: string; about: string; button: string; run: () => Promise<void> }> = {
    cache: {
      title: t('Recalculate the budget'),
      about: t('Works out every month again from your transactions. Nothing is deleted.'),
      button: t('Recalculate'),
      run: async () => {
        await send('reset-budget-cache');
        tell(t('The budget was recalculated.'));
      },
    },
    transactions: {
      title: t('Repair transactions'),
      about: t('Fixes blank payees on splits, and transfers that don’t match. It says what it changed.'),
      button: t('Repair'),
      run: async () => {
        const result = (await send('tools/fix-split-transactions')) as Record<string, unknown>;
        const count = repairedCount(result);
        tell(count === 0 ? t('Nothing needed repair.') : t('Repaired {{count}} transactions.', { count }));
      },
    },
    sync: {
      title: t('Start sync fresh'),
      about: t('Gives the server a new copy from this phone. Other devices then open the budget again from the server.'),
      button: t('Start fresh'),
      run: async () => {
        // Actual's own reset says what went wrong, and asks for the key when
        // an encrypted budget needs it.
        await dispatch(resetSync());
      },
    },
  };

  const onRun = async (which: Repair) => {
    setRunning(true);
    try {
      await repairs[which].run();
      setAsking(null);
    } catch (e) {
      showError(t('That repair didn’t finish.'), e);
    } finally {
      setRunning(false);
    }
  };

  const shown: Repair[] = syncId ? ['cache', 'transactions', 'sync'] : ['cache', 'transactions'];

  return (
    <Screen testId="about-screen" header={<Header back backLabel={t('Settings')} title={t('About and repair')} />}>
      <Section title={t('About')}>
        <ListRow title="Budgetier" right={<span className="t-dim s-label">{version || t('Development build')}</span>} testId="about-version" />
        {budgetId && <ListRow title={t('Budget ID')} subtitle={budgetId} onClick={() => copy(budgetId)} testId="about-budget-id" />}
        {syncId && <ListRow title={t('Sync ID')} subtitle={syncId} onClick={() => copy(syncId)} testId="about-sync-id" />}
      </Section>
      <p className="s-hint s-settings-hint">{t('Tap an ID to copy it, for help or the API.')}</p>

      <Section title={t('If something looks wrong')}>
        {shown.map(key => (
          <ListRow key={key} title={repairs[key].title} subtitle={repairs[key].about} onClick={() => setAsking(key)} chevron testId={`repair-${key}`} />
        ))}
      </Section>
      <p className="s-hint s-settings-hint">{t('Each one asks before it runs.')}</p>

      {canPickFolder() && (
        <Section title={t('Coming soon')}>
          <ListRow
            title={t('Folder check')}
            subtitle={t('Try keeping a budget in a folder you pick')}
            onClick={() => navigate('/preferences/folder-check')}
            chevron
            testId="about-folder-check"
          />
        </Section>
      )}

      {asking && (
        <Sheet title={repairs[asking].title} onClose={() => setAsking(null)} testId="repair-confirm">
          <div className="s-confirm-body">
            <p>{repairs[asking].about}</p>
            <Button variant="primary" block busy={running} onClick={() => void onRun(asking)} data-testid="repair-run">
              {repairs[asking].button}
            </Button>
            <Button variant="secondary" block onClick={() => setAsking(null)}>
              {t('Cancel')}
            </Button>
          </div>
        </Sheet>
      )}
    </Screen>
  );
}
