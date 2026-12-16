// Bills: Actual's schedules as a list of what's coming, grouped by week,
// with what each week costs. Editing still opens Actual's schedule editor.
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import * as monthUtils from '@actual-app/core/shared/months';
import { getScheduledAmount } from '@actual-app/core/shared/schedules';
import type { ScheduleEntity } from '@actual-app/core/types/models';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { getSchedulesQuery, useSchedules } from '@actual-app/web/src/hooks/useSchedules';

import { Empty, Header, IconButton, ListRow, Loading, Money, Screen, Section } from '../../ui/kit';

type GroupKey = 'late' | 'week' | 'next' | 'later';

export function groupFor(nextDate: string, today: string): GroupKey {
  const days = monthUtils.differenceInCalendarDays(nextDate, today);
  if (days < 0) return 'late';
  if (days < 7) return 'week';
  if (days < 14) return 'next';
  return 'later';
}

/** The next unpaid bill, for More's Bills row: its name, day and whether it's late. */
export function useNextBill() {
  const { t } = useTranslation();
  const locale = useLocale();
  const query = useMemo(() => getSchedulesQuery(), []);
  const { schedules, statuses, isLoading } = useSchedules({ query });
  const { data: payees = [] } = usePayees();
  const today = monthUtils.currentDay();
  return useMemo(() => {
    if (isLoading) return null;
    const next = schedules
      .filter(s => !s.completed && s.next_date && statuses.get(s.id) !== 'paid' && statuses.get(s.id) !== 'completed')
      .sort((a, b) => (a.next_date < b.next_date ? -1 : 1))[0];
    if (!next) return null;
    const name = next.name || payees.find(p => p.id === next._payee)?.name || t('Bill');
    return groupFor(next.next_date, today) === 'late'
      ? t('{{name}} is late', { name })
      : t('Next: {{name}}, {{day}}', { name, day: monthUtils.format(next.next_date, 'EEE MMM d', locale) });
  }, [isLoading, schedules, statuses, payees, today, locale, t]);
}

export function BillsScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale();
  const query = useMemo(() => getSchedulesQuery(), []);
  const { schedules, statuses, isLoading } = useSchedules({ query });
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const today = monthUtils.currentDay();

  const groups = useMemo(() => {
    const out: Record<GroupKey, ScheduleEntity[]> = { late: [], week: [], next: [], later: [] };
    for (const s of schedules) {
      if (s.completed || !s.next_date) continue;
      const status = statuses.get(s.id);
      if (status === 'paid' || status === 'completed') continue;
      out[groupFor(s.next_date, today)].push(s);
    }
    for (const list of Object.values(out)) list.sort((a, b) => (a.next_date < b.next_date ? -1 : 1));
    return out;
  }, [schedules, statuses, today]);

  const titles: Record<GroupKey, string> = {
    late: t('Late'),
    week: t('This week'),
    next: t('Next week'),
    later: t('Later'),
  };

  const header = (
    <Header
      back="/more"
      backLabel={t('More')}
      title={t('Bills')}
      right={<IconButton icon="plus" label={t('Add a bill')} onClick={() => navigate('/schedules/new')} />}
    />
  );
  if (isLoading) return <Screen header={header}><Loading /></Screen>;

  const any = (Object.keys(groups) as GroupKey[]).some(k => groups[k].length);
  return (
    <Screen header={header} testId="bills-screen">
      {!any && (
        <Empty icon="calendar" title={t('No bills yet')}>
          <span>{t('Open a charge that repeats, like rent or a subscription, and tap Repeat this.')}</span>
        </Empty>
      )}
      {(Object.keys(groups) as GroupKey[]).map(key => {
        const list = groups[key];
        if (!list.length) return null;
        const total = list.reduce((sum, s) => sum + getScheduledAmount(s._amount), 0);
        return (
          <Section key={key} title={titles[key]} right={<Money value={total} tone={total < 0 ? 'text' : 'volt'} />}>
            {list.map(s => {
              const payee = payees.find(p => p.id === s._payee);
              const account = accounts.find(a => a.id === s._account);
              const approx = typeof s._amount === 'object' || s._amountOp === 'isapprox';
              return (
                <ListRow
                  key={s.id}
                  title={s.name || payee?.name || t('Bill')}
                  subtitle={[monthUtils.format(s.next_date, 'EEE MMM d', locale), account?.name].filter(Boolean).join(' · ')}
                  right={
                    <span className="s-bill-amount">
                      {approx && <span className="t-dim s-label">{t('about')} </span>}
                      <Money value={getScheduledAmount(s._amount)} tone={key === 'late' ? 'flare' : 'text'} />
                    </span>
                  }
                  onClick={() => navigate(`/schedules/${s.id}`)}
                  testId={`bill-${s.id}`}
                />
              );
            })}
          </Section>
        );
      })}
      <Section>
        <ListRow icon="calendar" title={t('All schedules')} subtitle={t('Including finished ones')} onClick={() => navigate('/settings/schedules')} chevron testId="nav-schedules" />
      </Section>
    </Screen>
  );
}
