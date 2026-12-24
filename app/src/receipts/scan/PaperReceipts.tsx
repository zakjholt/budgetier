// The Receipts screen's paper receipts: the button that opens the camera,
// the scanned receipts already in the budget that wait for the bank's
// charge, and older scans still waiting to be linked, with what each is
// waiting on. Tapping one opens what can be done with it.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';

import { useChanges } from '../../changes/ChangesProvider';

import { Icon } from '../../ui/icons';
import { Empty, ListRow, Money, Section } from '../../ui/kit';
import { ActionSheet, Sheet } from '../../ui/Sheet';
import { useShowError } from '../../ui/errors';
import { candidatesFor } from '../match';
import type { MatchTx } from '../match';
import { friendlyDay, PhotoSheet, usePhotoUrl } from '../ReceiptCard';

import { isLinked, keepWaiting, mergeWith, paidFrom, removalDay, removeWaiting } from './instant';
import type { BankTx, Waiting } from './instant';
import type { Scan } from './matchScan';
import { ScanPhotoInput } from './ScanScreen';
import { deleteScan, linkScan, scanReceipt } from './scans';
import { useLinkedAccounts, useWaitingReceipts, useWaitingStatus, waitingLook } from './useInstant';
import { needsLook, useScans, useScanStatus, useToday } from './useScans';

export function PaperReceipts() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const showError = useShowError();
  const scans = useScans();
  const status = useScanStatus(scans);
  const [menu, setMenu] = useState<Scan | null>(null);
  const [picking, setPicking] = useState<{ scan: Scan; txs: MatchTx[]; suggested: boolean } | null>(null);
  const [viewing, setViewing] = useState<Scan | null>(null);
  const today = useToday();

  const describe = (scan: Scan) => {
    const day = friendlyDay(scan.date, i18n.language);
    const look = needsLook(scan, status, today);
    const count = status?.choices.get(scan.id)?.length ?? 0;
    if (look === 'pick') return t('{{day}} · {{count}} charges could be it, pick one', { day, count });
    if (look === 'stale') return t('{{day}} · No charge yet. Paid cash? Link or delete it', { day });
    return t('{{day}} · Waiting for the charge', { day });
  };

  const pick = (scan: Scan) => {
    const suggested = status?.choices.get(scan.id);
    const txs = suggested ?? candidatesFor(scanReceipt(scan), status?.txs ?? [], status?.taken ?? new Set());
    setPicking({ scan, txs, suggested: !!suggested });
  };

  const run = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      showError(what, e);
    }
  };

  return (
    <Section title={t('Paper receipts')}>
      <ScanPhotoInput>
        <span className="s-listrow-icon">
          <Icon name="camera" size={18} />
        </span>
        <span className="s-listrow-text">
          <span className="s-listrow-title">{t('Scan a receipt')}</span>
          <span className="s-listrow-sub">{t('Take a photo; it counts in your budget right away')}</span>
        </span>
        <Icon name="chevronRight" size={16} className="s-listrow-chevron" />
      </ScanPhotoInput>

      <WaitingForBank />

      {(scans ?? []).map(scan => (
        <ListRow
          key={scan.id}
          icon="receipt"
          title={scan.merchant}
          subtitle={describe(scan)}
          right={<Money value={-scan.total} />}
          onClick={() => setMenu(scan)}
          testId={needsLook(scan, status, today) ? 'scan-needs-look' : 'scan-waiting'}
        />
      ))}

      {menu && (
        <ActionSheet
          title={menu.merchant}
          testId="scan-menu"
          onClose={() => setMenu(null)}
          actions={[
            { key: 'add', label: t('Add to budget'), icon: 'plus' as const, onSelect: () => navigate(`/receipts/scan?scan=${encodeURIComponent(menu.id)}`) },
            ...(menu.photo ? [{ key: 'photo', label: t('View photo'), icon: 'eye' as const, onSelect: () => setViewing(menu) }] : []),
            { key: 'link', label: t('Link to a charge'), icon: 'link' as const, onSelect: () => pick(menu) },
            {
              key: 'delete',
              label: t('Delete this receipt'),
              icon: 'trash' as const,
              danger: true,
              onSelect: () => void run(t('The receipt couldn’t be deleted.'), () => deleteScan(menu.id)),
            },
          ]}
        />
      )}

      {viewing && <ScanPhoto scan={viewing} onClose={() => setViewing(null)} />}

      {picking && (
        <Sheet title={t('Link {{merchant}} receipt', { merchant: picking.scan.merchant })} onClose={() => setPicking(null)} testId="link-scan">
          {picking.txs.length === 0 ? (
            <Empty icon="search" title={t('No charges near this date')} />
          ) : (
            <>
              <p className="s-hint" style={{ padding: '0 16px 8px', margin: 0 }}>
                {picking.suggested
                  ? t('These charges fit the receipt’s total and day.')
                  : t('Charges near the receipt’s day, closest first.')}
              </p>
              {picking.txs.map(tx => (
                <button
                  key={tx.id}
                  type="button"
                  className="s-option"
                  data-testid="scan-option"
                  onClick={() =>
                    void run(t('The receipt couldn’t be linked.'), async () => {
                      await linkScan(picking.scan, tx, true);
                      setPicking(null);
                    })
                  }
                >
                  <span>
                    {tx.payeeName || tx.importedPayee || t('No payee')} · {friendlyDay(tx.date, i18n.language)}
                  </span>
                  <Money value={tx.amount} />
                </button>
              ))}
            </>
          )}
        </Sheet>
      )}
    </Section>
  );
}

function ScanPhoto({ scan, onClose }: { scan: Scan; onClose: () => void }) {
  const { t } = useTranslation();
  const url = usePhotoUrl(scan.id);
  if (!url) {
    return (
      <Sheet title={scan.merchant} onClose={onClose} testId="receipt-photo">
        <Empty icon="receipt" title={t('The photo is on the phone that scanned it')} />
      </Sheet>
    );
  }
  return <PhotoSheet url={url} title={scan.merchant} onClose={onClose} />;
}

/**
 * Scanned receipts already in the budget whose bank charge hasn't come yet:
 * pick the charge when a few could be it, or, when none has come, say it was
 * paid cash, keep it, or remove it.
 */
function WaitingForBank() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const showError = useShowError();
  const format = useFormat();
  const { recordTransactions, txInfo } = useChanges();
  const waiting = useWaitingReceipts();
  const status = useWaitingStatus(waiting);
  const linked = useLinkedAccounts();
  const { data: accounts = [] } = useAccounts();
  const today = useToday();
  const [menu, setMenu] = useState<Waiting | null>(null);
  const [picking, setPicking] = useState<{ w: Waiting; txs: BankTx[] } | null>(null);
  const [cash, setCash] = useState<Waiting | null>(null);

  if (!waiting || waiting.length === 0) return null;

  const describe = (w: Waiting) => {
    const day = friendlyDay(w.link.date, i18n.language);
    const look = waitingLook(w, status, today, linked);
    if (look === 'pick') return t('{{day}} · {{count}} bank charges could be it, pick one', { day, count: status?.choices.get(w.tx.id)?.length ?? 0 });
    if (look === 'warn' || look === 'remove') return t('{{day}} · No charge yet. Removing on {{removal}} unless you keep it', { day, removal: friendlyDay(removalDay(w.link.date), i18n.language) });
    if (look === 'ask') return t('{{day}} · No charge yet. Paid cash, keep it, or remove it?', { day });
    return t('{{day}} · In your budget, waiting for the bank', { day });
  };

  const run = async (what: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      showError(what, e);
    }
  };

  const remove = (w: Waiting) =>
    run(t('The receipt couldn’t be removed.'), async () => {
      const rows = await removeWaiting([w]);
      const top = rows.find(r => r.id === w.tx.id);
      if (!top) return;
      recordTransactions(
        { label: t('Removed a receipt with no charge'), source: 'receipts', kind: 'transactions', tx: { kind: 'delete', rows: [{ id: top.id, ...txInfo(top), before: top, after: {} }], deleted: rows as never } },
        t('Removed the {{amount}} receipt from {{merchant}}.', { amount: format(-w.tx.amount, 'financial'), merchant: w.link.merchant }),
      );
    });

  const cashAccounts = accounts.filter(a => !a.closed && !isLinked(a) && a.id !== cash?.tx.account);

  return (
    <>
      {waiting.map(w => {
        const look = waitingLook(w, status, today, linked);
        return (
          <ListRow
            key={w.tx.id}
            icon="receipt"
            title={w.link.merchant}
            subtitle={describe(w)}
            right={<Money value={w.tx.amount} tone="dim" />}
            onClick={() => setMenu(w)}
            testId={look ? 'pending-needs-look' : 'pending-receipt'}
          />
        );
      })}

      {menu && (
        <ActionSheet
          title={menu.link.merchant}
          testId="pending-menu"
          onClose={() => setMenu(null)}
          actions={[
            { key: 'open', label: t('Open transaction'), icon: 'eye' as const, onSelect: () => navigate(`/transactions/${menu.tx.id}`) },
            ...(status?.choices.has(menu.tx.id)
              ? [{ key: 'pick', label: t('Pick the bank’s charge'), icon: 'link' as const, onSelect: () => setPicking({ w: menu, txs: status.choices.get(menu.tx.id) ?? [] }) }]
              : []),
            { key: 'cash', label: t('Paid cash'), icon: 'accounts' as const, onSelect: () => setCash(menu) },
            ...(menu.link.kept
              ? []
              : [{ key: 'keep', label: t('Keep it, the charge is still coming'), icon: 'check' as const, onSelect: () => void run(t('The receipt couldn’t be kept.'), () => keepWaiting(menu.tx.id, menu.link)) }]),
            { key: 'remove', label: t('Remove it from the budget'), icon: 'trash' as const, danger: true, onSelect: () => void remove(menu) },
          ]}
        />
      )}

      {picking && (
        <Sheet title={t('Which charge is {{merchant}}?', { merchant: picking.w.link.merchant })} onClose={() => setPicking(null)} testId="pick-bank-charge">
          <p className="s-hint" style={{ padding: '0 16px 8px', margin: 0 }}>
            {t('The one you pick becomes this transaction, at the bank’s amount, and keeps your category.')}
          </p>
          {picking.txs.map(tx => (
            <button
              key={tx.id}
              type="button"
              className="s-option"
              data-testid="bank-charge-option"
              onClick={() =>
                void run(t('The charge couldn’t be merged.'), async () => {
                  await mergeWith(picking.w, tx);
                  setPicking(null);
                })
              }
            >
              <span>
                {tx.importedPayee || tx.payeeName || t('No payee')} · {friendlyDay(tx.date, i18n.language)}
              </span>
              <Money value={tx.amount} />
            </button>
          ))}
        </Sheet>
      )}

      {cash && (
        <Sheet title={t('Paid from which account?')} onClose={() => setCash(null)} testId="paid-cash">
          {cashAccounts.length === 0 ? (
            <Empty icon="accounts" title={t('Add a cash account first')}>
              {t('Accounts that bank sync doesn’t fill show here.')}
            </Empty>
          ) : (
            cashAccounts.map(a => (
              <button
                key={a.id}
                type="button"
                className="s-option"
                data-testid="cash-account"
                onClick={() =>
                  void run(t('The receipt couldn’t be moved.'), async () => {
                    await paidFrom(cash.tx.id, cash.link, a.id);
                    setCash(null);
                  })
                }
              >
                <span>{a.name}</span>
              </button>
            ))
          )}
        </Sheet>
      )}
    </>
  );
}
