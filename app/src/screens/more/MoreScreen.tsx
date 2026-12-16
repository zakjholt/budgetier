// The More tab, grouped by job: bills and rules, connections, this budget
// and your server. Things that already live where you use them (sync, undo,
// adding or reordering accounts) are not repeated here.
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { closeBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useMultiuserEnabled, useServerURL, useServerVersion } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import { signOut } from '@actual-app/web/src/users/usersSlice';

import { Header, ListRow, Screen, Section } from '../../ui/kit';

export function MoreScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [budgetName] = useMetadataPref('budgetName');
  const [cloudFileId] = useMetadataPref('cloudFileId');
  const serverURL = useServerURL();
  const serverVersion = useServerVersion();
  const multiuser = useMultiuserEnabled();
  const user = useSelector(state => state.user.data);

  return (
    <Screen testId="more" header={<Header title={t('More')} />}>
      <Section title={t('Money in and out')}>
        <ListRow icon="calendar" title={t('Bills')} subtitle={t('What’s coming up, and repeating charges')} onClick={() => navigate('/bills')} chevron testId="nav-bills" />
        <ListRow icon="rules" title={t('Rules')} subtitle={t('Where charges go on their own')} onClick={() => navigate('/rules')} chevron testId="nav-rules" />
        <ListRow icon="payee" title={t('Payees')} onClick={() => navigate('/payees')} chevron testId="nav-payees" />
        <ListRow icon="tag" title={t('Tags')} subtitle={t('Labels you add to transactions')} onClick={() => navigate('/tags')} chevron testId="nav-tags" />
      </Section>

      <Section title={t('Connections')}>
        <ListRow icon="link" title={t('Receipts and bank sync')} subtitle={t('Gmail order emails and linked banks')} onClick={() => navigate('/connections')} chevron testId="nav-connections" />
      </Section>

      <Section title={t('This budget')}>
        <ListRow
          icon="file"
          title={budgetName || t('Budget')}
          subtitle={cloudFileId ? t('Synced with your server') : t('On this device only')}
          right={<span className="t-dim s-label">{t('Switch')}</span>}
          onClick={() => void dispatch(closeBudget())}
          testId="switch-budget"
        />
        <ListRow icon="history" title={t('Recent changes')} subtitle={t('Bulk changes, what each changed, and undo')} onClick={() => navigate('/changes')} chevron testId="nav-changes" />
        <ListRow icon="settings" title={t('Settings')} subtitle={t('Display, backups and encryption')} onClick={() => navigate('/preferences')} chevron testId="nav-settings" />
      </Section>

      {serverURL && (
        <Section title={t('Your server')}>
          <ListRow
            icon="server"
            title={serverURL.replace(/^https?:\/\//, '')}
            subtitle={[user?.displayName, serverVersion ? t('Actual server {{version}}', { version: serverVersion }) : null].filter(Boolean).join(' · ') || undefined}
          />
          {multiuser && (
            <>
              <ListRow icon="key" title={t('Who can open this budget')} onClick={() => navigate('/user-access')} chevron testId="nav-user-access" />
              <ListRow icon="user" title={t('Users on this server')} onClick={() => navigate('/user-directory')} chevron testId="nav-users" />
            </>
          )}
          <ListRow icon="logout" title={t('Sign out')} danger onClick={() => void dispatch(signOut())} testId="sign-out" />
        </Section>
      )}
      <p className="s-hint" style={{ padding: '12px 16px 24px' }}>
        {t('Budgetier for Actual Budget. Your data stays in your budget file and on your own server.')}
      </p>
    </Screen>
  );
}
