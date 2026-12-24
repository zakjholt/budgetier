// Recent changes: every bulk change made on this phone, newest first, and
// what other devices changed, from the sync history this phone keeps.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';

import { useChanges } from '../../changes/ChangesProvider';
import { findEntry, readJournal, subscribe, type JournalEntry } from '../../changes/journal';
import { PreviewRowList } from '../../changes/PreviewSheet';
import { Button, Empty, Header, ListRow, Screen, Section, Segmented } from '../../ui/kit';
import type { IconName } from '../../ui/icons';

type Filter = 'all' | 'budget' | 'transactions' | 'devices';

type Session = {
  node: string;
  start: number;
  end: number;
  count: number;
  datasets: Record<string, number>;
  budgets: Array<{ month?: string; category?: string; amount: unknown }>;
};

function useJournal(budgetId: string | undefined) {
  const version = useSyncExternalStore(subscribe, () => localStorage.getItem(`budgetier.changes.${budgetId}`) ?? '');
  return useMemo(() => readJournal(budgetId), [budgetId, version]); // eslint-disable-line react-hooks/exhaustive-deps
}

const ICONS: Record<JournalEntry['source'], IconName> = {
  'month-tools': 'calendar',
  'next-step': 'budget',
  cover: 'budget',
  'group-menu': 'budget',
  'category-menu': 'budget',
  transactions: 'accounts',
  assistant: 'ask',
  undo: 'undo',
  reports: 'reports',
  bills: 'calendar',
  goals: 'budget',
  receipts: 'receipt',
};

function dayLabel(at: number, locale: string | undefined, t: TFunction) {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  if (d.toDateString() === today.toDateString()) return t('Today');
  if (d.toDateString() === yesterday.toDateString()) return t('Yesterday');
  return d.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
}

const time = (at: number, locale: string | undefined) => new Date(at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

export function summary(entry: JournalEntry, t: TFunction) {
  if (entry.kind === 'bill') return t('1 bill');
  if (entry.kind === 'transactions') {
    const n = entry.tx?.rows.length ?? 0;
    return n === 1 ? t('1 transaction') : t('{{count}} transactions', { count: n });
  }
  const rows = new Set((entry.cells ?? []).filter(c => !c.identity).map(c => `${c.category ?? c.row}/${c.month ?? ''}`));
  return rows.size === 1 ? t('1 budget') : t('{{count}} budgets', { count: rows.size });
}

export function RecentChangesScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const locale = useLocale()?.code;
  const { budgetId } = useChanges();
  const entries = useJournal(budgetId);
  const [filter, setFilter] = useState<Filter>('all');

  const shown = entries.filter(e => filter === 'all' || (filter === 'budget' ? e.kind === 'budget' : e.kind === 'transactions' || e.kind === 'bill'));
  const days: Array<[string, JournalEntry[]]> = [];
  for (const e of shown) {
    const label = dayLabel(e.at, locale, t);
    const last = days[days.length - 1];
    if (last && last[0] === label) last[1].push(e);
    else days.push([label, [e]]);
  }

  return (
    <Screen testId="recent-changes" header={<Header title={t('Recent changes')} back />}>
      <div style={{ padding: '8px 16px' }}>
        <Segmented
          label={t('Show')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('All') },
            { value: 'budget', label: t('Budget') },
            { value: 'transactions', label: t('Transactions') },
            { value: 'devices', label: t('Other devices') },
          ]}
        />
      </div>
      {filter === 'devices' ? (
        <OtherDevices />
      ) : shown.length === 0 ? (
        <Empty icon="history" title={t('No changes yet')}>
          {t('Bulk changes you make on this phone show here for 90 days, with what each one changed.')}
        </Empty>
      ) : (
        days.map(([day, list]) => (
          <Section key={day} title={day}>
            {list.map(e => (
              <ListRow
                key={e.id}
                icon={ICONS[e.source]}
                title={<span className={e.undoneAt ? 's-log-undone' : undefined}>{e.source === 'undo' ? t('Undid: {{label}}', { label: e.label }) : e.label}</span>}
                subtitle={[time(e.at, locale), summary(e, t), e.undoneAt ? t('Undone') : null].filter(Boolean).join(' · ')}
                onClick={() => navigate(`/changes/${e.id}`)}
                chevron
                testId="change-entry"
              />
            ))}
          </Section>
        ))
      )}
      <p className="s-hint" style={{ padding: '12px 16px 24px' }}>
        {t('Kept on this phone. Changes made on other devices show under Other devices, from the sync history this phone has.')}
      </p>
    </Screen>
  );
}

function OtherDevices() {
  const { t } = useTranslation();
  const locale = useLocale()?.code;
  const { data: { list: categories } = { list: [] } } = useCategories();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  useEffect(() => {
    let live = true;
    void (send('budgetier/recent-messages' as never, { since: Date.now() - 90 * 86400000 } as never) as Promise<Session[]>)
      .then(s => live && setSessions(s))
      .catch(() => live && setSessions([]));
    return () => {
      live = false;
    };
  }, []);
  if (!sessions) return <p className="s-hint" style={{ padding: 16 }}>{t('Reading the sync history…')}</p>;
  if (sessions.length === 0) {
    return (
      <Empty icon="history" title={t('Nothing from other devices')}>
        {t('No other device has changed this budget in the sync history this phone keeps.')}
      </Empty>
    );
  }
  const what = (s: Session) => {
    const budgets = (s.datasets.zero_budgets ?? 0) + (s.datasets.reflect_budgets ?? 0);
    const tx = s.datasets.transactions ?? 0;
    const other = s.count - budgets - tx;
    return [
      budgets ? t('{{count}} budget changes', { count: budgets }) : null,
      tx ? t('{{count}} transaction changes', { count: tx }) : null,
      other ? t('{{count}} other changes', { count: other }) : null,
    ]
      .filter(Boolean)
      .join(', ');
  };
  return (
    <Section title={t('Other devices')}>
      {sessions.slice(0, 60).map(s => {
        const named = s.budgets.slice(0, 3).map(b => categories.find(c => c.id === b.category)?.name).filter(Boolean);
        return (
          <ListRow
            key={`${s.node}-${s.end}`}
            icon="sync"
            title={t('Device {{id}}', { id: s.node.slice(-4).toUpperCase() })}
            subtitle={[
              `${new Date(s.end).toLocaleDateString(locale, { month: 'short', day: 'numeric' })} ${time(s.end, locale)}`,
              what(s),
              named.length ? named.join(', ') : null,
            ]
              .filter(Boolean)
              .join(' · ')}
            testId="device-session"
          />
        );
      })}
    </Section>
  );
}

export function ChangeEntryScreen() {
  const { t } = useTranslation();
  const locale = useLocale()?.code;
  const { id = '' } = useParams();
  const { budgetId, openUndo, describeEntry } = useChanges();
  const entries = useJournal(budgetId);
  const entry = entries.find(e => e.id === id) ?? findEntry(budgetId, id);
  if (!entry) {
    return (
      <Screen header={<Header title={t('Change')} back />}>
        <Empty icon="history" title={t('This change is no longer kept')} />
      </Screen>
    );
  }
  const { rows, order } = describeEntry(entry);
  const undoneBy = entries.find(e => e.undoOf === entry.id);
  return (
    <Screen
      testId="change-detail"
      header={<Header title={entry.source === 'undo' ? t('Undo') : t('Change')} back />}
      footer={
        !entry.undoneAt && entry.source !== 'undo' ? (
          <div className="s-preview-actions">
            <Button block variant="secondary" icon="undo" onClick={() => void openUndo(entry)} data-testid="undo-entry">
              {t('Undo this change')}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="s-preview" style={{ paddingTop: 12 }}>
        <p className="s-preview-sub" style={{ fontSize: 16, color: 'var(--text)' }}>
          {entry.source === 'undo' ? t('Undid: {{label}}', { label: entry.label }) : entry.label}
        </p>
        <p className="s-preview-sub">
          {[
            new Date(entry.at).toLocaleString(locale, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
            t('on this phone'),
            summary(entry, t),
          ].join(' · ')}
        </p>
        {entry.undoneAt && (
          <p className="s-preview-sub">
            {t('Undone {{when}}.', { when: new Date(undoneBy?.at ?? entry.undoneAt).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}
          </p>
        )}
        {order ? (
          <div className="s-preview-order">
            <div>
              <ol>{order.before.map((n, i) => <li key={i}>{n}</li>)}</ol>
            </div>
            <div>
              <ol>{order.after.map((n, i) => <li key={i}>{n}</li>)}</ol>
            </div>
          </div>
        ) : (
          <PreviewRowList rows={rows} />
        )}
      </div>
    </Screen>
  );
}
