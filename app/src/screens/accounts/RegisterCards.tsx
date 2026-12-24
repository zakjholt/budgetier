// The cards above a register: balance tiles, bank sync and reconciling.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountEntity } from '@actual-app/core/types/models';
import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import { useSelector } from '@actual-app/web/src/redux';
import * as bindings from '@actual-app/web/src/spreadsheet/bindings';
import { Icon } from '../../ui/icons';
import { Button, Label, Money, cx } from '../../ui/kit';
import { days } from '../../receipts/match';
import { WINDOW } from '../../receipts/scan/matchScan';
import { useWaitingReceipts } from '../../receipts/scan/useInstant';
import { useToday } from '../../receipts/scan/useScans';

// Sheet bindings, both named cells and query-backed ones.
export type Binding = { name: string; query?: unknown } | Parameters<typeof useSheetValue>[0];
export function useNumber(binding: Binding | null): number | null {
  const value = useSheetValue(binding as never) as number | null | undefined;
  return binding ? (value ?? 0) : null;
}

export function MiniCard({ label, binding, testId }: { label: string; binding: Binding; testId: string }) {
  const value = useNumber(binding);
  return (
    <div className="s-minicard">
      <Label>{label}</Label>
      <Money value={value} tone={(value ?? 0) < 0 ? 'flare' : 'text'} testId={testId} />
    </div>
  );
}

export function BankSyncCard({ account, onSync, onLink, onFix }: { account: AccountEntity; onSync: () => void; onLink: () => void; onFix: () => void }) {
  const { t } = useTranslation();
  const syncing = useSelector(state => state.account.accountsSyncing.includes(account.id));
  const failed = useSelector(state => !!state.account.failedAccounts[account.id]) || isAccountFailedSync(account);
  if (!account.bank) {
    return (
      <button type="button" className="s-minicard" onClick={onLink} data-testid="bank-link-card">
        <Label>{t('Bank sync')}</Label>
        <span className="s-minicard-value t-link">{t('Link to bank')}</span>
      </button>
    );
  }
  const last = account.last_sync ? new Date(Number(account.last_sync)) : null;
  return (
    <button type="button" className="s-minicard" onClick={failed && !syncing ? onFix : onSync} data-testid="bank-sync-card">
      <Label>{t('Bank sync')}</Label>
      <span className={cx('s-minicard-value', syncing ? 't-wire' : failed ? 't-flare' : 't-volt')}>
        {syncing ? t('Syncing…') : failed ? t('Needs attention') : last ? relativeTime(last) : t('Linked')}
      </span>
    </button>
  );
}

function relativeTime(date: Date) {
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function ReconcileBar({
  account,
  target,
  onExit,
  onDone,
  onCreate,
}: {
  account: AccountEntity;
  target: number;
  onExit: () => void;
  onDone: () => Promise<void>;
  onCreate: (diff: number) => Promise<void>;
}) {
  const { t } = useTranslation();
  const cleared = useNumber(bindings.accountBalanceCleared(account.id)) ?? 0;
  const [busy, setBusy] = useState(false);
  const diff = target - cleared;
  // Receipts in this account whose charge hasn't come after the matching window.
  const today = useToday();
  const late = (useWaitingReceipts() ?? []).filter(w => w.tx.account === account.id && days(w.link.date, today) > WINDOW.after);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cx('s-banner', diff === 0 ? 's-banner-volt' : 's-banner-wire')} data-testid="reconcile-bar">
      <Icon name="reconcile" size={18} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {diff === 0 ? (
          <span>{t('All reconciled. Your cleared balance matches the bank.')}</span>
        ) : (
          <span>
            {t('Cleared balance')} <Money value={cleared} /> {t('differs from your bank by')} <Money value={diff} tone="flare" />
          </span>
        )}
        {late.length > 0 && (
          <span className="t-dim" data-testid="reconcile-late-receipts">
            {t('{{count}} scanned receipts here are still pending with no bank charge after 10 days. They aren’t in the cleared balance.', { count: late.length })}
          </span>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {diff === 0 ? (
            <Button variant="primary" busy={busy} onClick={() => void run(onDone)}>{t('Lock reconciled')}</Button>
          ) : (
            <Button busy={busy} onClick={() => void run(() => onCreate(diff))}>{t('Create adjustment')}</Button>
          )}
          <Button variant="ghost" onClick={onExit}>{t('Exit')}</Button>
        </div>
      </div>
    </div>
  );
}
