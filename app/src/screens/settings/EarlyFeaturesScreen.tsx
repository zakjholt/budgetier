// Settings › Early features: Actual's experiments that Budgetier uses, in
// plain words. Each is saved in the budget (Actual's `flags.*`), so turning
// one on changes it for everyone. Experiments Budgetier doesn't read, and the
// app lock switch (App lock has its own row), are left out. Goals isn't one:
// every category sheet offers a goal, and the first one saved turns Actual's
// goal setting on for the budget.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { FeatureFlag } from '@actual-app/core/types/prefs';

import { useFeatureFlag } from '@actual-app/web/src/hooks/useFeatureFlag';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { Button, Header, ListRow, Screen, Section } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

import { OnOff } from './SettingsScreen';

export const EARLY_FEATURES: Array<{ flag: FeatureFlag; title: string; subtitle: string }> = [
  { flag: 'formulaMode', title: 'Formula mode', subtitle: 'Formula cards on dashboards, and formulas in rules' },
  { flag: 'currency', title: 'Currency', subtitle: 'Pick a currency in Number and date format' },
  { flag: 'sankeyReport', title: 'Sankey report', subtitle: 'A dashboard card showing where money flows' },
  { flag: 'balanceForecastReport', title: 'Balance forecast', subtitle: 'A dashboard card projecting account balances' },
  { flag: 'budgetAnalysisReport', title: 'Budget analysis', subtitle: 'A dashboard card comparing budgeted and spent over time' },
];

type Feature = (typeof EARLY_FEATURES)[number];

function FeatureRow({ feature, onTurnOn }: { feature: Feature; onTurnOn: (f: Feature) => void }) {
  const { t } = useTranslation();
  const { flag, title, subtitle } = feature;
  const on = useFeatureFlag(flag);
  const [, setFlag] = useSyncedPref(`flags.${flag}`);
  // Turning one on asks first, as budget type does; turning it off doesn't.
  return (
    <ListRow
      title={t(title)}
      subtitle={t(subtitle)}
      right={<OnOff on={on} />}
      onClick={() => (on ? setFlag('false') : onTurnOn(feature))}
      testId={`early-${flag}`}
    />
  );
}

function TurnOnSheet({ feature, onClose }: { feature: Feature; onClose: () => void }) {
  const { t } = useTranslation();
  const [, setFlag] = useSyncedPref(`flags.${feature.flag}`);
  return (
    <Sheet title={t('Turn on {{feature}}?', { feature: t(feature.title) })} onClose={onClose} testId="early-confirm">
      <div className="s-confirm-body">
        <p>{t('Actual is still testing this, so it may change or go away. It changes the budget on every phone and computer that opens it, and you can turn it off again here.')}</p>
        <Button
          variant="primary"
          onClick={() => {
            setFlag('true');
            onClose();
          }}
          data-testid="early-confirm-on"
        >
          {t('Turn on')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('Not now')}
        </Button>
      </div>
    </Sheet>
  );
}

/** How many of the early features are on, for the row in Settings. */
export function useEarlyFeaturesOn() {
  const flags = [
    useFeatureFlag('formulaMode'),
    useFeatureFlag('currency'),
    useFeatureFlag('sankeyReport'),
    useFeatureFlag('balanceForecastReport'),
    useFeatureFlag('budgetAnalysisReport'),
  ];
  return flags.filter(Boolean).length;
}

export function EarlyFeaturesScreen() {
  const { t } = useTranslation();
  const [asking, setAsking] = useState<Feature | null>(null);
  return (
    <Screen testId="early-features-screen" header={<Header back backLabel={t('Settings')} title={t('Early features')} />}>
      <p className="s-hint s-early-intro">
        {t('Features Actual is still testing. They may change or go away, and Actual warns they can harm your data, so back up first.')}
      </p>
      <Section title={t('Saved in the budget')}>
        {EARLY_FEATURES.map(f => (
          <FeatureRow key={f.flag} feature={f} onTurnOn={setAsking} />
        ))}
      </Section>
      <p className="s-hint s-settings-hint">{t('Turning one on changes the budget for everyone who opens it.')}</p>
      {asking && <TurnOnSheet feature={asking} onClose={() => setAsking(null)} />}
    </Screen>
  );
}
