// On a charge that paid a bill: which bill, when the next one is, and a way
// to take the link off when Actual matched the wrong charge.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';

import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { Icon } from '../../ui/icons';

type Row = { id: string; name: string | null; next_date: string | null; completed: boolean; _payee: string | null };

export function BillLinkCard({ scheduleId, onUnlink }: { scheduleId: string; onUnlink?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale();
  const { data: payees = [] } = usePayees();
  const [bill, setBill] = useState<Row | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (aqlQuery(q('schedules').filter({ id: scheduleId }).select(['id', 'name', 'next_date', 'completed', '_payee'])) as Promise<{ data: Row[] }>)
      .then(({ data }) => !cancelled && setBill(data[0] ?? null))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [scheduleId]);
  if (!bill) return null;
  const name = bill.name || payees.find(p => p.id === bill._payee)?.name || t('Bill');
  return (
    <section className="s-card s-bill-link" data-testid="bill-link">
      <button type="button" className="s-bill-link-main" onClick={() => navigate(`/bills/${bill.id}`)}>
        <Icon name="repeat" size={18} className="t-volt" />
        <span className="s-bill-switch-text">
          <span>{t('Paid the {{name}} bill', { name })}</span>
          {bill.next_date && !bill.completed && (
            <span className="t-dim">{t('Next one {{day}}', { day: monthUtils.format(bill.next_date, 'EEE MMM d', locale) })}</span>
          )}
        </span>
        <Icon name="chevronRight" size={16} className="t-dim" />
      </button>
      {onUnlink && (
        <button type="button" className="s-link" style={{ alignSelf: 'flex-start', minHeight: 32 }} onClick={onUnlink} data-testid="bill-unlink">
          {t('Not this bill')}
        </button>
      )}
    </section>
  );
}
