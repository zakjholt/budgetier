// The receipt matched to a transaction, on the transaction's details.
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { TFunction } from 'i18next';

import { useNotes } from '@actual-app/web/src/hooks/useNotes';

import { Icon } from '../ui/icons';
import { Button, Money } from '../ui/kit';

import { gmailAvailable } from './gmail';
import { gmailLink, orderLink } from './parse';
import { NOTE_PREFIX, parseLink, removeLink } from './store';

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

export function ReceiptCard({ transactionId }: { transactionId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const link = parseLink(useNotes(`${NOTE_PREFIX}${transactionId}`));
  if (!link) return null;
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
