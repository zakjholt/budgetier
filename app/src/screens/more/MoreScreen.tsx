// The More tab: everything that isn't a daily screen. Managing payees,
// rules, schedules, tags and bank sync; settings; undo and redo; privacy;
// sync; export; switching budget files; the server and signing out.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';

import { closeBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { sync } from '@actual-app/web/src/app/appSlice';
import { useMultiuserEnabled, useServerURL, useServerVersion } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import { redo, undo } from '@actual-app/web/src/undo';
import { signOut } from '@actual-app/web/src/users/usersSlice';

import { Header, ListRow, Screen, Section } from '../../ui/kit';

export function MoreScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [budgetName] = useMetadataPref('budgetName');
  const [cloudFileId] = useMetadataPref('cloudFileId');
  const [privacy, setPrivacy] = useSyncedPref('isPrivacyEnabled');
  const serverURL = useServerURL();
  const serverVersion = useServerVersion();
  const multiuser = useMultiuserEnabled();
  const user = useSelector(state => state.user.data);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const privacyOn = String(privacy) === 'true';

  const onSync = async () => {
    setSyncing(true);
    try {
      await dispatch(sync());
    } finally {
      setSyncing(false);
    }
  };

  const onExport = async () => {
    setExporting(true);
    try {
      const response = (await send('export-budget')) as { data?: Buffer; error?: string };
      if (response.error) {
        dispatch(addNotification({ notification: { type: 'error', message: t('Export failed: {{error}}', { error: response.error }) } }));
      } else if (response.data) {
        const date = new Date().toISOString().slice(0, 10);
        await window.Actual.saveFile(response.data, `${date}-${budgetName || 'budget'}.zip`, t('Export budget'));
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <Screen testId="more" header={<Header title={t('More')} />}>
      <Section title={t('Budget')}>
        <ListRow
          icon="file"
          title={budgetName || t('Budget')}
          subtitle={cloudFileId ? t('Synced with your server') : t('On this device only')}
          right={<span className="t-dim s-label">{t('Switch')}</span>}
          onClick={() => void dispatch(closeBudget())}
          testId="switch-budget"
        />
        {cloudFileId && (
          <ListRow icon="sync" title={syncing ? t('Syncing…') : t('Sync now')} onClick={() => void onSync()} testId="sync-now" />
        )}
        <ListRow icon="undo" title={t('Undo')} onClick={() => undo()} testId="undo" />
        <ListRow icon="redo" title={t('Redo')} onClick={() => redo()} testId="redo" />
        <ListRow
          icon={privacyOn ? 'eyeOff' : 'eye'}
          title={t('Privacy mode')}
          subtitle={t('Blur amounts until you tap them')}
          right={<span className={privacyOn ? 't-volt s-label' : 't-dim s-label'}>{privacyOn ? t('On') : t('Off')}</span>}
          onClick={() => setPrivacy(privacyOn ? 'false' : 'true')}
          testId="privacy-mode"
        />
      </Section>

      <Section title={t('Manage')}>
        <ListRow icon="payee" title={t('Payees')} onClick={() => navigate('/payees')} chevron testId="nav-payees" />
        <ListRow icon="rules" title={t('Rules')} onClick={() => navigate('/rules')} chevron testId="nav-rules" />
        <ListRow icon="calendar" title={t('Schedules')} onClick={() => navigate('/schedules')} chevron testId="nav-schedules" />
        <ListRow icon="tag" title={t('Tags')} onClick={() => navigate('/tags')} chevron testId="nav-tags" />
        <ListRow icon="bank" title={t('Bank sync')} onClick={() => navigate('/bank-sync')} chevron testId="nav-bank-sync" />
        <ListRow icon="receipt" title={t('Receipts')} subtitle={t('Match order emails to transactions')} onClick={() => navigate('/receipts')} chevron testId="nav-receipts" />
        <ListRow icon="grip" title={t('Reorder categories')} onClick={() => navigate('/reorder/categories')} chevron testId="nav-reorder-categories" />
        <ListRow icon="grip" title={t('Reorder accounts')} onClick={() => navigate('/reorder/accounts')} chevron testId="nav-reorder-accounts" />
        <ListRow icon="accounts" title={t('Add account')} onClick={() => dispatch(pushModal({ modal: { name: 'add-account', options: {} } }))} chevron />
      </Section>

      <Section title={t('Settings')}>
        <ListRow icon="settings" title={t('Settings')} subtitle={t('Format, currency, budget type, encryption and more')} onClick={() => navigate('/settings')} chevron testId="nav-settings" />
        <ListRow icon="bell" title={t('Notifications')} onClick={() => navigate('/notifications')} chevron />
        <ListRow icon="download" title={exporting ? t('Exporting…') : t('Export budget')} subtitle={t('A zip file you can import into any Actual')} onClick={() => void onExport()} testId="export-budget" />
        {multiuser && (
          <>
            <ListRow icon="user" title={t('User directory')} onClick={() => navigate('/user-directory')} chevron />
            <ListRow icon="key" title={t('User access')} onClick={() => navigate('/user-access')} chevron />
          </>
        )}
      </Section>

      <Section title={t('Server')}>
        <ListRow
          icon="server"
          title={serverURL ? serverURL.replace(/^https?:\/\//, '') : t('No server')}
          subtitle={serverVersion ? t('Actual server {{version}}', { version: serverVersion }) : undefined}
        />
        {user?.displayName && <ListRow icon="user" title={user.displayName} />}
        {serverURL && <ListRow icon="logout" title={t('Sign out')} danger onClick={() => void dispatch(signOut())} testId="sign-out" />}
      </Section>
      <p className="s-hint" style={{ padding: '12px 16px 24px' }}>
        {t('Budgetier for Actual Budget. Your data stays in your budget file and on your own server.')}
      </p>
    </Screen>
  );
}
