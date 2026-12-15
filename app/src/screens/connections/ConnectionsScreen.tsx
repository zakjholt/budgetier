// Everything Budgetier reads from outside your budget, on one screen:
// order emails from Gmail, and banks linked for sync.
import { useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useSyncAndDownloadMutation } from '@actual-app/web/src/accounts';

import { checkReceipts } from '../../receipts/check';
import { gmailAvailable, subscribeGmailAvailable } from '../../receipts/gmail';
import { useDeviceState, useOpenReceipts } from '../../receipts/useOpenReceipts';
import { Button, Header, ListRow, Screen, Section } from '../../ui/kit';

export function ConnectionsScreen() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const state = useDeviceState();
  const open = useOpenReceipts();
  const available = useSyncExternalStore(subscribeGmailAvailable, gmailAvailable);
  const { data: accounts = [] } = useAccounts();
  const syncAndDownload = useSyncAndDownloadMutation();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = accounts.filter(a => a.bank && !a.closed);

  const check = async () => {
    setChecking(true);
    setError(null);
    try {
      await checkReceipts({ interactive: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  };

  const waiting = open?.length ?? 0;
  return (
    <Screen testId="connections-screen" header={<Header back backLabel={t('More')} title={t('Connections')} />}>
      <Section title={t('Receipts from Gmail')}>
        <ListRow
          icon="mail"
          title={state.connected ? (state.email ?? t('Connected')) : t('Not connected')}
          subtitle={
            state.connected
              ? state.lastChecked
                ? t('Last checked {{time}}', { time: new Date(state.lastChecked).toLocaleString(i18n.language) })
                : t('Not checked yet')
              : available
                ? t('Match order emails to your charges')
                : t('Works in the Android app, or on your own server')
          }
          right={waiting > 0 ? <span className="t-flare s-label">{t('{{count}} waiting', { count: waiting })}</span> : undefined}
          onClick={() => navigate('/receipts')}
          chevron
          testId="nav-receipts"
        />
        {state.connected && available && (
          <div style={{ padding: '8px 16px' }}>
            <Button block icon="sync" onClick={() => void check()} busy={checking} data-testid="connections-check">
              {checking ? t('Checking…') : t('Check now')}
            </Button>
            {error && <p className="t-danger s-hint">{error}</p>}
          </div>
        )}
      </Section>

      <Section title={t('Bank sync')}>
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
              right={failed ? <span className="t-danger s-label">{t('Needs you')}</span> : undefined}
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
