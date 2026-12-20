// Settings › Early features: Actual's experiments that Budgetier uses, in
// plain words. Each is saved in the budget (Actual's `flags.*`), so turning
// one on changes it for everyone. Experiments Budgetier doesn't read, and the
// app lock switch (App lock has its own row), are left out.
import { useTranslation } from 'react-i18next';

import type { FeatureFlag } from '@actual-app/core/types/prefs';

import { useFeatureFlag } from '@actual-app/web/src/hooks/useFeatureFlag';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { Header, ListRow, Screen, Section } from '../../ui/kit';

import { OnOff } from './SettingsScreen';

export const EARLY_FEATURES: Array<{ flag: FeatureFlag; title: string; subtitle: string }> = [
  { flag: 'goalTemplatesEnabled', title: 'Goals', subtitle: 'Set goals on categories and fill the month from them' },
  { flag: 'formulaMode', title: 'Formula mode', subtitle: 'Formula cards on dashboards, and formulas in rules' },
  { flag: 'currency', title: 'Currency', subtitle: 'Pick a currency in Number and date format' },
  { flag: 'sankeyReport', title: 'Sankey report', subtitle: 'A dashboard card showing where money flows' },
  { flag: 'balanceForecastReport', title: 'Balance forecast', subtitle: 'A dashboard card projecting account balances' },
  { flag: 'budgetAnalysisReport', title: 'Budget analysis', subtitle: 'A dashboard card comparing budgeted and spent over time' },
];

function FeatureRow({ flag, title, subtitle }: (typeof EARLY_FEATURES)[number]) {
  const { t } = useTranslation();
  const on = useFeatureFlag(flag);
  const [, setFlag] = useSyncedPref(`flags.${flag}`);
  return <ListRow title={t(title)} subtitle={t(subtitle)} right={<OnOff on={on} />} onClick={() => setFlag(String(!on))} testId={`early-${flag}`} />;
}

/** How many of the early features are on, for the row in Settings. */
export function useEarlyFeaturesOn() {
  const flags = [
    useFeatureFlag('goalTemplatesEnabled'),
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
  return (
    <Screen testId="early-features-screen" header={<Header back backLabel={t('Settings')} title={t('Early features')} />}>
      <p className="s-hint s-early-intro">
        {t('Features Actual is still testing. They may change or go away, and Actual warns they can harm your data, so back up first.')}
      </p>
      <Section title={t('Saved in the budget')}>
        {EARLY_FEATURES.map(f => (
          <FeatureRow key={f.flag} {...f} />
        ))}
      </Section>
      <p className="s-hint s-settings-hint">{t('Turning one on changes the budget for everyone who opens it.')}</p>
    </Screen>
  );
}
