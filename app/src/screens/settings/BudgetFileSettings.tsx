// Settings › Number and date format, Budget type and Encryption: each opens
// straight onto Actual's own control for it, instead of the top of Actual's
// full settings list. These are saved in the budget, so they change every
// device that opens it.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { BudgetTypeSettings } from '@actual-app/web/src/components/settings/BudgetTypeSettings';
import { CurrencySettings } from '@actual-app/web/src/components/settings/Currency';
import { EncryptionSettings } from '@actual-app/web/src/components/settings/Encryption';
import { FormatSettings } from '@actual-app/web/src/components/settings/Format';
import { useFeatureFlag } from '@actual-app/web/src/hooks/useFeatureFlag';

import { Header, Screen } from '../../ui/kit';

function ActualSetting({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Screen testId={testId} header={<Header back backLabel={t('Settings')} title={title} />}>
      <div className="s-actual-setting">{children}</div>
    </Screen>
  );
}

export function FormatScreen() {
  const { t } = useTranslation();
  const currency = useFeatureFlag('currency');
  return (
    <ActualSetting title={t('Number and date format')} testId="format-screen">
      <FormatSettings />
      {currency && <CurrencySettings />}
    </ActualSetting>
  );
}

export function BudgetTypeScreen() {
  const { t } = useTranslation();
  return (
    <ActualSetting title={t('Budget type')} testId="budget-type-screen">
      <BudgetTypeSettings />
    </ActualSetting>
  );
}

export function EncryptionScreen() {
  const { t } = useTranslation();
  return (
    <ActualSetting title={t('Encryption')} testId="encryption-screen">
      <EncryptionSettings />
    </ActualSetting>
  );
}
