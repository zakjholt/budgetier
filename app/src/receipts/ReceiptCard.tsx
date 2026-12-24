// The receipt matched to a transaction, on the transaction's details.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { TFunction } from 'i18next';

import { useNotes } from '@actual-app/web/src/hooks/useNotes';

import { Icon } from '../ui/icons';
import { Button, Money } from '../ui/kit';
import { PhotoViewer } from '../ui/PhotoViewer';

import { gmailAvailable } from './gmail';
import { gmailLink, orderLink } from './parse';
import { getPhoto } from './scan/photos';
import { ScanPhotoInput } from './scan/ScanScreen';
import { unmerge } from './scan/instant';
import { SCAN_PREFIX, unlinkScan } from './scan/scans';
import { NOTE_PREFIX, parseLink, removeLink } from './store';
import type { ReceiptLink } from './store';

export function friendlyDay(day: string, locale?: string) {
  return new Date(`${day}T12:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function itemsLabel(label: string | null, count: number | null, t: TFunction) {
  if (!label) return null;
  if (count && count > 1) return t('{{count}} items: {{label}}', { count, label });
  return label;
}

function open(url: string) {
  window.open(url, '_blank', 'noopener');
}

/** A receipt photo kept on this phone, as an address to show it, or null. */
export function usePhotoUrl(id: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    let made: string | null = null;
    void getPhoto(id)
      .then(blob => {
        if (!live || !blob || typeof URL.createObjectURL !== 'function') return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [id]);
  return url;
}

/** A receipt photo over the whole screen, to zoom in on. */
export function PhotoSheet({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  return <PhotoViewer url={url} title={title} onClose={onClose} />;
}

export function ReceiptCard({ transactionId, amount }: { transactionId: string; amount?: number }) {
  const { t } = useTranslation();
  const link = parseLink(useNotes(`${NOTE_PREFIX}${transactionId}`));
  if (!link) {
    // A charge with no receipt yet: one can be scanned for it.
    return amount != null && amount < 0 ? (
      <ScanPhotoInput transactionId={transactionId} className="s-btn s-btn-block" testId="scan-for-transaction">
        <Icon name="camera" size={18} />
        <span>{t('Scan a receipt')}</span>
      </ScanPhotoInput>
    ) : null;
  }
  if (link.source === 'scan') return <ScannedCard transactionId={transactionId} link={link} />;
  return <EmailCard transactionId={transactionId} link={link} />;
}

function ScannedCard({ transactionId, link }: { transactionId: string; link: ReceiptLink }) {
  const { t, i18n } = useTranslation();
  const photoId = link.photo ? link.messageId.slice(SCAN_PREFIX.length) : null;
  const url = usePhotoUrl(photoId);
  const [viewing, setViewing] = useState(false);
  const charged = link.charged;
  return (
    <section className="s-card s-receipt" data-testid="receipt-card" aria-label={t('Receipt')}>
      <div className="s-card-head">
        <span className="s-receipt-title">
          <Icon name="receipt" size={16} />
          {t('Receipt from {{merchant}}', { merchant: link.merchant })}
        </span>
        <Money value={-link.total} />
      </div>
      <dl className="s-receipt-facts">
        <dt>{t('Bought')}</dt>
        <dd>{friendlyDay(link.date, i18n.language)}</dd>
        {link.tip != null && link.tip > 0 && (
          <>
            <dt>{t('Tip')}</dt>
            <dd>
              <Money value={-link.tip} />
            </dd>
          </>
        )}
        {charged != null && (
          <>
            <dt>{t('Charged')}</dt>
            <dd data-testid="receipt-charged">
              <Money value={-charged} />{' '}
              <span className="t-dim">
                {charged > link.total
                  ? t('({{amount}} more, likely a tip)', { amount: ((charged - link.total) / 100).toFixed(2) })
                  : t('({{amount}} less)', { amount: ((link.total - charged) / 100).toFixed(2) })}
              </span>
            </dd>
          </>
        )}
        <dt>{t('Photo')}</dt>
        <dd className="s-receipt-subject">{url ? t('On this phone') : link.photo ? t('On the phone that scanned it') : t('None')}</dd>
      </dl>
      <div className="s-receipt-actions">
        {url && (
          <Button icon="eye" className="s-receipt-wide" onClick={() => setViewing(true)} data-testid="view-receipt-photo">
            {t('View photo')}
          </Button>
        )}
        {link.merged ? (
          // The bank's charge was folded in by Budgetier: it can be put back.
          <Button variant="ghost" className="s-receipt-unlink" onClick={() => void unmerge(transactionId, link)} data-testid="unmerge-receipt">
            {t('Not this charge')}
          </Button>
        ) : (
          // A transaction made from the receipt keeps it; others can let it go.
          !link.created && (
            <Button variant="ghost" className="s-receipt-unlink" onClick={() => void unlinkScan(transactionId, link)} data-testid="unlink-receipt">
              {t('Unlink')}
            </Button>
          )
        )}
      </div>
      {viewing && url && <PhotoSheet url={url} title={link.merchant} onClose={() => setViewing(false)} />}
    </section>
  );
}

function EmailCard({ transactionId, link }: { transactionId: string; link: ReceiptLink }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const order = orderLink(link);
  const items = itemsLabel(link.label, link.count, t);
  return (
    <section className="s-card s-receipt" data-testid="receipt-card" aria-label={t('Receipt')}>
      <div className="s-card-head">
        <span className="s-receipt-title">
          <Icon name="receipt" size={16} />
          {link.kind === 'refund' ? t('Refund from {{merchant}}', { merchant: link.merchant }) : t('Receipt from {{merchant}}', { merchant: link.merchant })}
        </span>
        <Money value={link.kind === 'refund' ? link.total : -link.total} />
      </div>
      <dl className="s-receipt-facts">
        <dt>{t('Emailed')}</dt>
        <dd>{friendlyDay(link.date, i18n.language)}</dd>
        {link.orderId && (
          <>
            <dt>{t('Order')}</dt>
            <dd data-testid="receipt-order">{link.orderId}</dd>
          </>
        )}
        {items && (
          <>
            <dt>{t('Items')}</dt>
            <dd data-testid="receipt-items">{items}</dd>
          </>
        )}
        <dt>{t('Email')}</dt>
        <dd className="s-receipt-subject">{link.subject}</dd>
      </dl>
      <div className="s-receipt-actions">
        {order && (
          <Button icon="link" onClick={() => open(order)}>
            {t('Open order')}
          </Button>
        )}
        <Button icon="mail" className={order ? undefined : 's-receipt-wide'} onClick={() =>
            // Read it here where Gmail is connected; elsewhere, Gmail itself.
            gmailAvailable() ? navigate(`/email/${encodeURIComponent(link.messageId)}`) : open(gmailLink(link.messageId))
          }
        >
          {t('Open email')}
        </Button>
        <Button variant="ghost" className="s-receipt-unlink" onClick={() => void removeLink(transactionId, link.messageId)} data-testid="unlink-receipt">
          {t('Unlink')}
        </Button>
      </div>
    </section>
  );
}

/**
 * Where a transaction came from: the bank, a receipt, both, or typed in by
 * hand. Shown on every transaction's details.
 */
export function SourceCard({ transaction }: { transaction: { id: string; imported_id?: string | null; imported_payee?: string | null; cleared?: boolean; reconciled?: boolean } }) {
  const { t, i18n } = useTranslation();
  const link = parseLink(useNotes(`${NOTE_PREFIX}${transaction.id}`));
  const bank = !!transaction.imported_id;
  const waiting = !!link?.created && !transaction.cleared && !transaction.reconciled;
  return (
    <section className="s-card s-source" data-testid="source-card" aria-label={t('Where it came from')}>
      <div className="s-source-row" data-testid={bank ? 'source-bank' : link ? 'source-receipt-only' : 'source-hand'}>
        <Icon name={bank ? 'bank' : link ? 'receipt' : 'edit'} size={16} />
        <span className="s-source-text">
          <span className="s-source-title">
            {bank && link ? t('From the bank and a receipt') : bank ? t('From the bank') : link ? t('From a receipt') : t('Entered by hand')}
          </span>
          <span className="s-source-sub">
            {bank
              ? transaction.imported_payee
                ? t('The bank calls it “{{payee}}”', { payee: transaction.imported_payee })
                : t('Brought in by bank sync')
              : link
                ? waiting
                  ? t('Pending. Waiting for the bank’s charge since {{day}}', { day: friendlyDay(link.date, i18n.language) })
                  : link.source === 'scan'
                    ? t('Scanned {{day}}', { day: friendlyDay(link.date, i18n.language) })
                    : t('Emailed {{day}}', { day: friendlyDay(link.date, i18n.language) })
                : t('No bank charge or receipt is behind it')}
          </span>
        </span>
      </div>
    </section>
  );
}
