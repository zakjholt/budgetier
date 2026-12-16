// More › Bank sync: banks linked for sync, when each last synced, and which
// one stopped. Gmail receipts and the assistant have their own screens, one
// row each under More › Connections.
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useSyncAndDownloadMutation } from '@actual-app/web/src/accounts';

import { Header, ListRow, Screen, Section } from '../../ui/kit';

export function ConnectionsScreen() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { data: accounts = [] } = useAccounts();
  const syncAndDownload = useSyncAndDownloadMutation();
  const linked = accounts.filter(a => a.bank && !a.closed);

  return (
    <Screen testId="connections-screen" header={<Header back backLabel={t('More')} title={t('Bank sync')} />}>
      <Section title={t('Linked accounts')}>
        {linked.map(account => {
          const failed = isAccountFailedSync(account);
          const last = account.last_sync ? new Date(Number(account.last_sync)) : null;
          return (
            <ListRow
              key={account.id}
              icon="bank"
              title={account.name}
              subtitle={
                failed
                  ? t('Sync stopped, tap to fix')
                  : last
                    ? t('Synced {{time}}', { time: last.toLocaleString(i18n.language) })
                    : t('Not synced yet')
              }
              right={failed ? <span className="s-count">{t('Needs you')}</span> : undefined}
              onClick={() => navigate(`/accounts/${account.id}`)}
              chevron
            />
          );
        })}
        {linked.length > 1 && (
          <ListRow icon="sync" title={t('Sync all banks')} onClick={() => syncAndDownload.mutate({})} />
        )}
        <ListRow
          icon="link"
          title={linked.length ? t('Link another account') : t('Link a bank account')}
          onClick={() => navigate('/bank-sync')}
          chevron
          testId="nav-bank-sync"
        />
      </Section>
    </Screen>
  );
}
