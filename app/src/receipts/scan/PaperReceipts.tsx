// The Receipts screen's paper receipts: the button that opens the camera,
// and the scanned receipts still waiting for their charge, with what each is
// waiting on. Tapping one links it by hand, shows its photo or deletes it.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Icon } from '../../ui/icons';
import { Empty, ListRow, Money, Section } from '../../ui/kit';
import { ActionSheet, Sheet } from '../../ui/Sheet';
import { useShowError } from '../../ui/errors';
import { candidatesFor } from '../match';
import type { MatchTx } from '../match';
import { friendlyDay, PhotoSheet, usePhotoUrl } from '../ReceiptCard';

import type { Scan } from './matchScan';
import { ScanPhotoInput } from './ScanScreen';
import { deleteScan, linkScan, scanReceipt } from './scans';
import { needsLook, useScans, useScanStatus, useToday } from './useScans';

export function PaperReceipts() {
  const { t, i18n } = useTranslation();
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
          <span className="s-listrow-sub">{t('Take a photo; it’s matched when the charge posts')}</span>
        </span>
        <Icon name="chevronRight" size={16} className="s-listrow-chevron" />
      </ScanPhotoInput>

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
