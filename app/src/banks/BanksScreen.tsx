// More › Banks: every account's bank link in one list. Stopped links come
// first with a fix, then linked accounts by service, then accounts that
// aren't linked yet. Tapping one opens its sheet (sync, fix, what to bring in,
// unlink). The register, the account menu and Accounts' notice all open this
// screen or its sheet, so there's one way to link and one way to fix.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import type { AccountEntity } from '@actual-app/core/types/models';
import type { TFunction } from 'i18next';

import { useSyncAndDownloadMutation, useUnlinkAccountMutation } from '@actual-app/web/src/accounts/mutations';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useSelector } from '@actual-app/web/src/redux';

import { openPage, onReturnFromPage } from '../platform/bankBrowser';
import { Banner, Button, Empty, ListRow, Money, Screen, Header, Section } from '../ui/kit';
import { Sheet } from '../ui/Sheet';

import { linkState, needsSignIn, SERVICE_NAMES, SIMPLEFIN_BRIDGE, stopReason, type BankService } from './banks';
import { useBankServices, useEnableBankingSignIn } from './services';

export function syncedLabel(account: Pick<AccountEntity, 'last_sync'>, t: TFunction, now = Date.now()) {
  if (!account.last_sync) return t('Not synced yet');
  const minutes = Math.round((now - Number(account.last_sync)) / 60000);
  if (minutes < 1) return t('Synced just now');
  if (minutes < 60) return t('Synced {{count}} min ago', { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('Synced {{count}} h ago', { count: hours });
  return t('Synced {{count}} days ago', { count: Math.round(hours / 24) });
}

export function BanksScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data: accounts = [] } = useAccounts();
  const { serverStatus } = useBankServices();
  const syncAndDownload = useSyncAndDownloadMutation();
  const syncing = useSelector(state => state.account.accountsSyncing);

  const open = accounts.filter(a => !a.closed);
  const stopped = open.filter(a => linkState(a) === 'stopped');
  const linked = open.filter(a => linkState(a) === 'linked');
  const notLinked = open.filter(a => linkState(a) === 'not-linked');
  const offCount = notLinked.filter(a => a.offbudget).length;
  const [showOff, setShowOff] = useState(false);
  const byService = useMemo(() => {
    const groups = new Map<string, AccountEntity[]>();
    for (const a of linked) {
      const key = a.account_sync_source ?? 'other';
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    return [...groups.entries()];
  }, [linked]);

  const sheetId = params.get('account');
  const sheetAccount = sheetId ? accounts.find(a => a.id === sheetId) : undefined;
  const openSheet = (id: string) => setParams({ account: id }, { replace: true });
  const closeSheet = () => setParams({}, { replace: true });

  const header = <Header back="/more" backLabel={t('More')} title={t('Banks')} />;

  if (serverStatus === 'no-server') {
    return (
      <Screen header={header} testId="banks-screen">
        <Empty icon="bank" title={t('Bank sync needs your Actual server')}>
          <span>{t('This budget is kept on this phone only. Your Actual server is what fetches charges from your bank, so connect one from This budget under More to link a bank.')}</span>
        </Empty>
      </Screen>
    );
  }

  return (
    <Screen header={header} testId="banks-screen" onRefresh={() => syncAndDownload.mutateAsync({})}>
      {serverStatus === 'offline' && (
        <div style={{ padding: '12px 16px 0' }}>
          <Banner tone="wire" icon="cloud">{t('Your server can’t be reached right now, so banks can’t sync or link until it’s back.')}</Banner>
        </div>
      )}
      {stopped.map(account => (
        <div key={account.id} className="s-bank-fix" data-testid={`bank-stopped-${account.name}`}>
          <Banner tone="flare" icon="alert">
            <span>{t('{{name}} stopped syncing.', { name: account.name })} {stopReason(account, account.bankName, t)}</span>
          </Banner>
          <Button variant="primary" onClick={() => openSheet(account.id)} data-testid={`bank-fix-${account.name}`}>
            {t('Fix')}
          </Button>
        </div>
      ))}

      {byService.map(([service, list]) => (
        <Section key={service} title={t('Linked through {{service}}', { service: SERVICE_NAMES[service as BankService] ?? service })}>
          {list.map(account => (
            <ListRow
              key={account.id}
              icon="bank"
              title={account.name}
              subtitle={syncing.includes(account.id) ? t('Syncing…') : syncedLabel(account, t)}
              right={account.balance_current != null ? <Money value={account.balance_current} tone="dim" /> : undefined}
              onClick={() => openSheet(account.id)}
              chevron
              testId={`bank-linked-${account.name}`}
            />
          ))}
        </Section>
      ))}

      {notLinked.length > 0 && (
        <Section title={t('Not linked')}>
          {notLinked.filter(a => !a.offbudget || showOff).map(account => (
            <ListRow
              key={account.id}
              title={account.name}
              subtitle={account.offbudget ? t('Entered by hand · off budget') : t('Entered by hand')}
              right={
                <Button variant="ghost" onClick={() => navigate(`/banks/link?account=${account.id}`)} data-testid={`bank-link-${account.name}`}>
                  {t('Link')}
                </Button>
              }
            />
          ))}
          {/* Off-budget accounts (a house, a mortgage, a 401k) are mostly kept by hand, so they wait behind one row. */}
          {!showOff && offCount > 0 && (
            <ListRow
              title={offCount === 1 ? t('1 off-budget account') : t('{{count}} off-budget accounts', { count: offCount })}
              subtitle={notLinked.filter(a => a.offbudget).map(a => a.name).join(', ')}
              right={<span className="t-dim s-label">{t('Show')}</span>}
              onClick={() => setShowOff(true)}
              testId="banks-show-offbudget"
            />
          )}
        </Section>
      )}

      <div className="s-form">
        <Button variant="primary" icon="link" block onClick={() => navigate('/banks/link')} data-testid="bank-link-new">
          {t('Link a bank')}
        </Button>
        <p className="s-hint">{t('Pull down to sync now. Your Actual server does the syncing, and your bank password never reaches Budgetier.')}</p>
      </div>

      {sheetAccount && <BankSheet account={sheetAccount} onClose={closeSheet} />}
    </Screen>
  );
}

/** One account's bank link: why it stopped and the fix, or sync, settings and unlink. */
export function BankSheet({ account, onClose }: { account: AccountEntity; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const syncAndDownload = useSyncAndDownloadMutation();
  const unlink = useUnlinkAccountMutation();
  const enableBanking = useEnableBankingSignIn();
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const state = linkState(account);
  const service = account.account_sync_source as BankService | null;

  // After fixing SimpleFIN on its own site, sync this account when they come back.
  useEffect(() => {
    if (!waiting) return undefined;
    return onReturnFromPage(() => {
      setWaiting(false);
      syncAndDownload.mutate({ id: account.id });
    });
  }, [account.id, syncAndDownload, waiting]);

  if (state === 'not-linked') {
    return (
      <Sheet title={account.name} onClose={onClose} testId="bank-sheet">
        <div className="s-form">
          <p className="s-hint">{t('This account isn’t linked to a bank.')}</p>
          <Button variant="primary" block icon="link" onClick={() => navigate(`/banks/link?account=${account.id}`)}>
            {t('Link to my bank')}
          </Button>
        </div>
      </Sheet>
    );
  }

  const fix = () => {
    if (!needsSignIn(account)) {
      syncAndDownload.mutate({ id: account.id });
      onClose();
      return;
    }
    if (service === 'simpleFin') {
      setWaiting(true);
      void openPage(SIMPLEFIN_BRIDGE);
    } else if (service === 'enableBanking') {
      void enableBanking(account.id);
    } else {
      navigate(`/banks/link?account=${account.id}${service ? `&service=${service}` : ''}`);
    }
  };
  const fixLabel = !needsSignIn(account)
    ? t('Try again')
    : service === 'simpleFin'
      ? t('Fix at SimpleFIN Bridge')
      : t('Sign in at {{bank}} again', { bank: account.bankName || t('your bank') });

  return (
    <Sheet title={account.name} onClose={onClose} testId="bank-sheet">
      <div className="s-form">
        {state === 'stopped' ? (
          <>
            <Banner tone="flare" icon="alert">{stopReason(account, account.bankName, t)}</Banner>
            <p className="s-hint">{t('Nothing is lost: charges you missed come in once it’s fixed.')}</p>
            <Button variant="primary" block onClick={fix} data-testid="bank-fix">
              {fixLabel}
            </Button>
            {waiting && <p className="s-hint">{t('Come back here when you’re done, and Budgetier will sync {{name}}.', { name: account.name })}</p>}
          </>
        ) : (
          <p className="s-hint">
            {t('Linked to {{bank}} through {{service}}.', {
              bank: account.bankName || t('your bank'),
              service: service ? SERVICE_NAMES[service] : t('your server'),
            })}{' '}
            {syncedLabel(account, t)}
          </p>
        )}
      </div>
      {confirmUnlink ? (
        <div className="s-form">
          <p>{t('Unlink {{name}}? Its charges stay in your budget, and new ones stop coming in.', { name: account.name })}</p>
          <Button
            variant="danger"
            block
            onClick={() => {
              unlink.mutate({ id: account.id });
              onClose();
            }}
            data-testid="bank-unlink-confirm"
          >
            {t('Unlink')}
          </Button>
          <Button variant="ghost" block onClick={() => setConfirmUnlink(false)}>
            {t('Keep it linked')}
          </Button>
        </div>
      ) : (
        <>
          <ListRow icon="sync" title={t('Sync now')} onClick={() => { syncAndDownload.mutate({ id: account.id }); onClose(); }} testId="bank-sync-now" />
          <ListRow icon="settings" title={t('What to bring in')} subtitle={t('Pending charges, dates and payee names')} onClick={() => navigate(`/bank-sync/account/${account.id}/edit`)} chevron />
          <ListRow icon="accounts" title={t('Open {{name}}', { name: account.name })} onClick={() => navigate(`/accounts/${account.id}`)} chevron />
          <ListRow icon="link" title={t('Unlink from the bank')} subtitle={t('Keeps every charge; stops new ones')} danger onClick={() => setConfirmUnlink(true)} testId="bank-unlink" />
        </>
      )}
    </Sheet>
  );
}
