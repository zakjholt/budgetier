// The Accounts tab: net worth, on-budget and off-budget accounts (with
// account groups), closed accounts and bank sync status.
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import type { AccountEntity, AccountGroupEntity } from '@actual-app/core/types/models';

import { useSyncAndDownloadMutation } from '@actual-app/web/src/accounts/mutations';
import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';
import { buildAccountSide } from '@actual-app/web/src/components/sidebar/useSidebarAccountTree';
import { useAccountGroups } from '@actual-app/web/src/hooks/useAccountGroups';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import * as bindings from '@actual-app/web/src/spreadsheet/bindings';

import { AskButton } from '../../assistant/AskSheet';
import { Icon } from '../../ui/icons';
import { Banner, Button, Empty, Header, IconButton, Label, Money, Screen, cx, toneFor } from '../../ui/kit';
import { ActionSheet } from '../../ui/Sheet';
import { useSyncNow } from '../../ui/useSyncNow';

import { useAddAccountSheet } from './AddAccountSheet';

function useBalance(binding: unknown) {
  return (useSheetValue(binding as never) as number | null) ?? 0;
}

function SyncDot({ account }: { account: AccountEntity }) {
  const syncing = useSelector(state => state.account.accountsSyncing.includes(account.id));
  const failed = useSelector(state => !!state.account.failedAccounts[account.id]);
  if (account.bank == null) return null;
  const state = syncing ? 'pending' : failed || isAccountFailedSync(account) ? 'failed' : 'ok';
  return <span className={cx('s-dot', `s-dot-${state}`)} aria-label={state === 'failed' ? 'Bank sync failed' : state === 'pending' ? 'Syncing' : 'Linked to bank'} />;
}

function AccountRow({ account, indent }: { account: AccountEntity; indent?: boolean }) {
  const navigate = useNavigate();
  const balance = useBalance(bindings.accountBalance(account.id));
  return (
    <button
      type="button"
      className="s-acct"
      style={indent ? { paddingLeft: 30 } : undefined}
      onClick={() => navigate(`/accounts/${account.id}`)}
      data-testid={`account-${account.name}`}
    >
      <SyncDot account={account} />
      <span className="s-acct-name">
        <span>{account.name}</span>
      </span>
      <Money value={balance} tone={balance < 0 ? 'flare' : 'text'} />
      <Icon name="chevronRight" size={16} className="t-dim" />
    </button>
  );
}

function SideHeader({ id, label, binding }: { id: string; label: string; binding: unknown }) {
  const navigate = useNavigate();
  const balance = useBalance(binding);
  return (
    <button type="button" className="s-group" style={{ gridTemplateColumns: '1fr auto 16px' }} onClick={() => navigate(`/accounts/${id}`)}>
      <span className="s-group-name">{label}</span>
      <Money value={balance} />
      <Icon name="chevronRight" size={14} className="t-dim" />
    </button>
  );
}

function GroupHeader({ group, offbudget, open, onToggle }: { group: AccountGroupEntity; offbudget: boolean; open: boolean; onToggle: () => void }) {
  const dispatch = useDispatch();
  const balance = useBalance(bindings.accountGroupBalance(group.id, offbudget));
  return (
    <div className="s-acct" style={{ height: 44 }}>
      <button type="button" onClick={onToggle} aria-expanded={open} style={{ background: 'none', border: 0, color: 'var(--dim)', display: 'flex', padding: 0 }} aria-label={group.name}>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
      </button>
      <button
        type="button"
        className="s-acct-name"
        style={{ background: 'none', border: 0, padding: 0, color: 'var(--text-2)', textAlign: 'left' }}
        onClick={() => dispatch(pushModal({ modal: { name: 'account-group-menu', options: { groupId: group.id, isOffBudget: offbudget } } }))}
      >
        <span>{group.name}</span>
      </button>
      <Money value={balance} tone="dim" />
    </div>
  );
}

function Side({ accounts, groups, offbudget }: { accounts: AccountEntity[]; groups: AccountGroupEntity[]; offbudget: boolean }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const side = buildAccountSide(accounts, groups);
  return (
    <>
      {side.buckets.map(bucket =>
        bucket.group == null ? (
          bucket.accounts.map(account => <AccountRow key={account.id} account={account} />)
        ) : (
          <Fragment key={bucket.group.id}>
            <GroupHeader
              group={bucket.group}
              offbudget={offbudget}
              open={open[bucket.group.id] ?? true}
              onToggle={() => setOpen({ ...open, [bucket.group!.id]: !(open[bucket.group!.id] ?? true) })}
            />
            {(open[bucket.group.id] ?? true) && bucket.accounts.map(account => <AccountRow key={account.id} account={account} indent />)}
          </Fragment>
        ),
      )}
    </>
  );
}

export function AccountsScreen() {
  const { t } = useTranslation();
  const syncNow = useSyncNow();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { data: accounts = [] } = useAccounts();
  const { data: groups = [] } = useAccountGroups();
  const [showClosed, setShowClosed] = useLocalPref('ui.showClosedAccounts');
  const syncAndDownload = useSyncAndDownloadMutation();
  const syncing = useSelector(state => state.account.accountsSyncing.length > 0);
  const total = useBalance(bindings.allAccountBalance());

  const onBudget = accounts.filter(a => !a.offbudget && !a.closed);
  const offBudget = accounts.filter(a => a.offbudget && !a.closed);
  const closed = accounts.filter(a => a.closed);
  const hasLinked = accounts.some(a => a.bank != null);
  const addAccount = useAddAccountSheet();
  const [addMenu, setAddMenu] = useState(false);
  const extras = (
    <>
      {addAccount.sheet}
      {addMenu && (
        <ActionSheet
          title={t('Add')}
          onClose={() => setAddMenu(false)}
          testId="add-account-menu"
          actions={[
            { key: 'account', label: t('Add an account'), icon: 'accounts', onSelect: () => { setAddMenu(false); addAccount.open(); } },
            { key: 'group', label: t('Add an account group'), icon: 'plus', onSelect: () => { setAddMenu(false); dispatch(pushModal({ modal: { name: 'new-account-group' } })); } },
          ]}
        />
      )}
    </>
  );
  const stopped = accounts.filter(a => a.bank != null && !a.closed && isAccountFailedSync(a));

  const header = (
    <Header
      title={t('Accounts')}
      left={
        hasLinked ? (
          <IconButton icon="sync" label={t('Sync all banks')} onClick={() => syncAndDownload.mutate({})} className={syncing ? 't-wire' : undefined} />
        ) : undefined
      }
      right={
        <>
          <AskButton screen={{ kind: 'general' }} />
          <IconButton icon="grip" label={t('Reorder accounts')} onClick={() => navigate('/reorder/accounts')} data-testid="nav-reorder-accounts" />
          <IconButton icon="plus" label={t('Add account or group')} onClick={() => setAddMenu(true)} />
        </>
      }
    />
  );

  if (accounts.length === 0) {
    return (
      <Screen onRefresh={syncNow} header={header} testId="accounts-screen">
        <Empty icon="accounts" title={t('No accounts yet')}>
          <span>{t('Add a checking, savings or credit card account to start tracking transactions.')}</span>
          <Button variant="primary" icon="plus" onClick={addAccount.open} data-testid="accounts-add-first">
            {t('Add an account')}
          </Button>
        </Empty>
        {extras}
      </Screen>
    );
  }

  return (
    <Screen onRefresh={syncNow} header={header} testId="accounts-screen">
      <button type="button" className="s-networth" style={{ background: 'none', border: 0, width: '100%', textAlign: 'left', color: 'inherit' }} onClick={() => navigate('/accounts/all')}>
        <Label>{t('Net worth')}</Label>
        <Money value={total} tone={toneFor(total, { zero: 'text' })} className="s-big" testId="net-worth" />
      </button>
      {stopped.length > 0 && (
        <button
          type="button"
          className="s-plain-button"
          style={{ display: 'block', width: '100%', padding: '0 16px 12px' }}
          onClick={() => navigate(stopped.length === 1 ? `/banks?account=${stopped[0].id}` : '/banks')}
          data-testid="banks-stopped"
        >
          <Banner tone="flare" icon="alert">
            {stopped.length === 1
              ? t('{{name}} stopped syncing. Tap to fix it.', { name: stopped[0].name })
              : t('{{count}} accounts stopped syncing. Tap to fix them.', { count: stopped.length })}
          </Banner>
        </button>
      )}
      {onBudget.length > 0 && (
        <>
          <SideHeader id="onbudget" label={t('On budget')} binding={bindings.onBudgetAccountBalance()} />
          <Side accounts={onBudget} groups={groups} offbudget={false} />
        </>
      )}
      {offBudget.length > 0 && (
        <>
          <SideHeader id="offbudget" label={t('Off budget')} binding={bindings.offBudgetAccountBalance()} />
          <Side accounts={offBudget} groups={groups} offbudget />
        </>
      )}
      {closed.length > 0 && (
        <>
          <button type="button" className="s-group" style={{ gridTemplateColumns: '1fr auto 16px' }} onClick={() => setShowClosed(!showClosed)} aria-expanded={!!showClosed}>
            <span className="s-group-name">{t('Closed accounts')}</span>
            <span className="s-label">{closed.length}</span>
            <Icon name={showClosed ? 'chevronDown' : 'chevronRight'} size={14} className="t-dim" />
          </button>
          {showClosed && closed.map(account => <AccountRow key={account.id} account={account} />)}
        </>
      )}
      {extras}
    </Screen>
  );
}
