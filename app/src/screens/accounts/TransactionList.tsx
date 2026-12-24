// The register's rows, grouped by day, with paging as you scroll.
import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import * as monthUtils from '@actual-app/core/shared/months';
import { isPreviewId } from '@actual-app/core/shared/transactions';
import type { IntegerAmount } from '@actual-app/core/shared/util';
import type { TransactionEntity } from '@actual-app/core/types/models';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategoriesById } from '@actual-app/web/src/hooks/useCategories';
import { useDisplayPayee } from '@actual-app/web/src/hooks/useDisplayPayee';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayeesById } from '@actual-app/web/src/hooks/usePayees';
import { useReceiptLinkIds } from '../../receipts/useReceiptLinks';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Button, Label, Money, cx } from '../../ui/kit';

export function LoadMore({ hasMore, loading, onMore }: { hasMore: boolean; loading: boolean; onMore: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hasMore || typeof IntersectionObserver === 'undefined' || !ref.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) onMore();
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [hasMore, onMore]);
  if (!hasMore) return null;
  return (
    <div ref={ref} style={{ display: 'flex', justifyContent: 'center', padding: 12 }}>
      <Button variant="ghost" busy={loading} onClick={onMore}>Load more</Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rows

/**
 * What a day's rows add up to, counting each split once: search lists a split
 * and its lines as separate rows, so a line whose split is also listed is
 * skipped.
 */
export function dayTotal(rows: readonly Pick<TransactionEntity, 'id' | 'amount' | 'is_child' | 'parent_id'>[]): number {
  const ids = new Set(rows.map(tx => tx.id));
  return rows.reduce((sum, tx) => (tx.is_child && tx.parent_id && ids.has(tx.parent_id) ? sum : sum + (tx.amount ?? 0)), 0);
}

export function TxList({
  transactions,
  balances,
  showRunning,
  showAccount,
  selected,
  onOpen,
  onLongPress,
  onToggleCleared,
  locale,
}: {
  transactions: TransactionEntity[];
  balances: Map<string, IntegerAmount>;
  showRunning: boolean;
  showAccount: boolean;
  selected: Set<string>;
  onOpen: (tx: TransactionEntity) => void;
  onLongPress: (tx: TransactionEntity) => void;
  onToggleCleared: (tx: TransactionEntity) => void;
  locale: ReturnType<typeof useLocale>;
}) {
  const today = monthUtils.currentDay();
  const year = today.slice(0, 4);
  const withReceipt = useReceiptLinkIds();
  const sections: Array<{ date: string; preview: boolean; rows: TransactionEntity[] }> = [];
  for (const tx of transactions) {
    const preview = isPreviewId(tx.id);
    const last = sections[sections.length - 1];
    if (last && last.date === tx.date && last.preview === preview) last.rows.push(tx);
    else sections.push({ date: tx.date, preview, rows: [tx] });
  }

  return (
    <div role="list" aria-label="Transactions">
      {sections.map((section, i) => (
        <Fragment key={`${section.date}-${section.preview}-${i}`}>
          <div className="s-daterow">
            <Label className={section.preview ? 't-wire' : undefined}>
              {section.preview ? 'Scheduled · ' : ''}
              {monthUtils.format(section.date, section.date.startsWith(year) ? 'EEE, MMM d' : 'EEE, MMM d, yyyy', locale)}
            </Label>
            {!section.preview && (
              <Money
                value={dayTotal(section.rows)}
                tone="dim"
                sign
                className="s-daterow-total"
                testId="day-total"
              />
            )}
          </div>
          {section.rows.map(tx => (
            <TxRow
              key={tx.id}
              tx={tx}
              balance={showRunning ? balances.get(tx.id) : undefined}
              showAccount={showAccount}
              hasReceipt={withReceipt.has(tx.id)}
              selected={selected.has(tx.id)}
              onOpen={onOpen}
              onLongPress={onLongPress}
              onToggleCleared={onToggleCleared}
            />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

function TxRow({
  tx,
  balance,
  showAccount,
  hasReceipt,
  selected,
  onOpen,
  onLongPress,
  onToggleCleared,
}: {
  tx: TransactionEntity;
  balance: number | undefined;
  showAccount: boolean;
  hasReceipt: boolean;
  selected: boolean;
  onOpen: (tx: TransactionEntity) => void;
  onLongPress: (tx: TransactionEntity) => void;
  onToggleCleared: (tx: TransactionEntity) => void;
}) {
  const { t } = useTranslation();
  const payeeName = useDisplayPayee({ transaction: tx });
  const { data: categories } = useCategoriesById();
  const { data: payees = {} } = usePayeesById();
  const { data: accounts = [] } = useAccounts();
  const preview = isPreviewId(tx.id);
  const payee = tx.payee ? payees[tx.payee] : undefined;
  const transferAccount = payee?.transfer_acct ? accounts.find(a => a.id === payee.transfer_acct) : undefined;
  const account = accounts.find(a => a.id === tx.account);

  const category = tx.category ? categories?.list[tx.category] : undefined;
  let categoryCell: ReactNode;
  if (tx.is_parent) categoryCell = <span className="t-wire">{t('Split')}</span>;
  else if (transferAccount) categoryCell = <span>{t('Transfer')}</span>;
  else if (category) categoryCell = <span>{category.name}</span>;
  else if (!preview && account && !account.offbudget) categoryCell = <span className="t-flare">{t('Uncategorized')}</span>;
  const dotColor = tx.is_parent
    ? 'var(--wire)'
    : transferAccount
      ? 'var(--dim)'
      : category
        ? groupTint(category.group)
        : 'var(--flare)';
  const extra: string[] = [];
  if (showAccount && account) extra.push(account.name);
  if (tx.notes) extra.push(tx.notes);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const startPress = () => {
    longPressed.current = false;
    timer.current = setTimeout(() => {
      longPressed.current = true;
      haptic('longPress');
      onLongPress(tx);
    }, 450);
  };
  const endPress = () => {
    if (timer.current) clearTimeout(timer.current);
  };


  return (
    <div
      role="listitem"
      className={cx('s-tx', preview && 's-tx-sched', selected && 's-tx-selected')}
      data-testid="transaction"
      data-id={tx.id}
      data-selected={selected || undefined}
    >
      <button
        type="button"
        className="s-tx-main s-tx-open"
        onClick={() => {
          if (longPressed.current) {
            longPressed.current = false;
            return;
          }
          onOpen(tx);
        }}
        onPointerDown={startPress}
        onPointerUp={endPress}
        onPointerLeave={endPress}
        onContextMenu={e => {
          e.preventDefault();
          onLongPress(tx);
        }}
      >
        <span className="s-tx-payee">
          {transferAccount && <Icon name="transfer" size={13} />}
          {preview && tx.schedule && <Icon name="repeat" size={12} />}
          <span className="s-tx-name">{payeeName || (transferAccount ? transferAccount.name : t('No payee'))}</span>
          {/* Where it came from: the bank, a receipt, both, or typed in. */}
          {!preview && tx.imported_id && (
            <span className="s-tx-source" role="img" aria-label={t('From the bank')} data-testid="tx-bank">
              <Icon name="bank" size={12} />
            </span>
          )}
          {hasReceipt && (
            <span className="s-tx-receipt" role="img" aria-label={t('Has receipt')} data-testid="tx-receipt">
              <Icon name="receipt" size={13} />
            </span>
          )}
          {!preview && !tx.imported_id && !hasReceipt && (
            <span className="s-tx-source s-tx-hand" role="img" aria-label={t('Entered by hand')} data-testid="tx-hand">
              <Icon name="edit" size={11} />
            </span>
          )}
        </span>
        <span className="s-tx-cat" data-testid="tx-category">
          {categoryCell && <span className="s-tx-dot" aria-hidden="true" style={{ background: dotColor }} />}
          {categoryCell && <span className="s-tx-catname">{categoryCell}</span>}
          {extra.length > 0 && <span className="s-tx-extra">{(categoryCell ? '· ' : '') + extra.join(' · ')}</span>}
        </span>
      </button>
      {preview ? (
        <span className="s-tx-amt">
          <Money value={tx.amount} tone="wire" sign={tx.amount > 0} />
        </span>
      ) : (
        <button
          type="button"
          className={cx('s-tx-amt', !tx.cleared && !tx.reconciled && 's-tx-pending')}
          aria-label={tx.reconciled ? t('Reconciled') : tx.cleared ? t('Cleared') : t('Not cleared')}
          aria-pressed={!!tx.cleared}
          onClick={() => {
            haptic('tick');
            onToggleCleared(tx);
          }}
        >
          <Money value={tx.amount} tone={!tx.cleared && !tx.reconciled ? 'dim' : tx.amount > 0 ? 'volt' : 'text'} sign={tx.amount > 0} />
          {!tx.cleared && !tx.reconciled ? (
            <span className="s-tx-state t-flare">{t('Pending')}</span>
          ) : balance != null ? (
            <Money value={balance} tone="dim" className="s-tx-balance" />
          ) : tx.reconciled ? (
            <span className="s-tx-state"><Icon name="lock" size={9} /></span>
          ) : null}
        </button>
      )}
    </div>
  );
}

const TINTS = ['var(--volt)', 'var(--wire)', 'var(--tint-1)', 'var(--tint-2)', 'var(--tint-3)', 'var(--tint-4)'];
function groupTint(group: string | undefined) {
  if (!group) return 'var(--dim)';
  let h = 0;
  for (let i = 0; i < group.length; i++) h = (h * 31 + group.charCodeAt(i)) | 0;
  return TINTS[Math.abs(h) % TINTS.length];
}
