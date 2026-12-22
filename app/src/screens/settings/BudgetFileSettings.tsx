// Settings saved in the budget, so they change every device that opens it:
// number and date format, and budget type, in Budgetier's own screens. Encryption,
// the server's sign-in method and API keys still frame Actual's own control.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import { numberFormats } from '@actual-app/core/shared/util';

import { ApiKeys } from '@actual-app/web/src/components/settings/ApiKeys';
import { AuthSettings } from '@actual-app/web/src/components/settings/AuthSettings';
import { CurrencySettings } from '@actual-app/web/src/components/settings/Currency';
import { EncryptionSettings } from '@actual-app/web/src/components/settings/Encryption';
import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { useDaysOfWeek } from '@actual-app/web/src/hooks/useDaysOfWeek';
import { useFeatureFlag } from '@actual-app/web/src/hooks/useFeatureFlag';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { isActualServer } from '../../storage/router';
import { useShowError } from '../../ui/errors';
import { Button, Header, ListRow, Money, Screen, Section } from '../../ui/kit';
import { ActionSheet, Sheet } from '../../ui/Sheet';

import { OnOff } from './SettingsScreen';

function ActualSetting({ title, testId, back, children }: { title: string; testId: string; back?: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Screen testId={testId} header={<Header back backLabel={back ?? t('Settings')} title={title} />}>
      <div className="s-actual-setting">{children}</div>
    </Screen>
  );
}

export const dateFormats = [
  { value: 'MM/dd/yyyy', label: 'MM/DD/YYYY' },
  { value: 'dd/MM/yyyy', label: 'DD/MM/YYYY' },
  { value: 'yyyy-MM-dd', label: 'YYYY-MM-DD' },
  { value: 'MM.dd.yyyy', label: 'MM.DD.YYYY' },
  { value: 'dd.MM.yyyy', label: 'DD.MM.YYYY' },
  { value: 'dd-MM-yyyy', label: 'DD-MM-YYYY' },
] as const;

type Picking = 'number' | 'date' | 'week' | null;

export function FormatScreen() {
  const { t } = useTranslation();
  const currency = useFeatureFlag('currency');
  const [numberFormat, setNumberFormat] = useSyncedPref('numberFormat');
  const [hideFraction, setHideFraction] = useSyncedPref('hideFraction');
  const [dateFormat, setDateFormat] = useSyncedPref('dateFormat');
  const [firstDay, setFirstDay] = useSyncedPref('firstDayOfWeekIdx');
  const days = useDaysOfWeek();
  const [picking, setPicking] = useState<Picking>(null);
  const decimalsHidden = String(hideFraction) === 'true';
  const number = numberFormats.find(f => f.value === (numberFormat || 'comma-dot')) ?? numberFormats[0];
  const numberLabel = (f: (typeof numberFormats)[number]) => (decimalsHidden ? f.labelNoFraction : f.label);
  const date = dateFormats.find(f => f.value === (dateFormat || 'MM/dd/yyyy')) ?? dateFormats[0];
  const day = String(firstDay || '0');

  return (
    <Screen testId="format-screen" header={<Header back backLabel={t('Settings')} title={t('Number and date format')} />}>
      <div className="s-format-sample" data-testid="format-sample">
        <span className="s-label">{t('How amounts look')}</span>
        <Money value={-125050} />
        <span className="s-hint">{t('Weeks start on {{day}}', { day: days[Number(day)] })}</span>
      </div>

      <Section title={t('Amounts')}>
        <ListRow title={t('Number format')} right={<span className="t-dim s-label">{numberLabel(number)}</span>} onClick={() => setPicking('number')} chevron testId="format-number" />
        <ListRow
          title={t('Hide cents')}
          subtitle={t('Show whole amounts only')}
          right={<OnOff on={decimalsHidden} />}
          onClick={() => setHideFraction(decimalsHidden ? 'false' : 'true')}
          testId="hide-fraction"
        />
      </Section>

      <Section title={t('Dates')}>
        <ListRow title={t('Date format')} right={<span className="t-dim s-label">{date.label}</span>} onClick={() => setPicking('date')} chevron testId="format-date" />
        <ListRow title={t('First day of the week')} right={<span className="t-dim s-label">{days[Number(day)]}</span>} onClick={() => setPicking('week')} chevron testId="format-week" />
      </Section>
      <p className="s-hint s-settings-hint">{t('Saved in the budget, so every phone and computer that opens it changes too.')}</p>

      {currency && (
        <Section title={t('Currency')}>
          <div className="s-actual-setting">
            <CurrencySettings />
          </div>
        </Section>
      )}

      {picking === 'number' && (
        <ActionSheet
          title={t('Number format')}
          testId="number-format-sheet"
          onClose={() => setPicking(null)}
          actions={numberFormats.map(f => ({ key: f.value, label: numberLabel(f), selected: f.value === number.value, onSelect: () => setNumberFormat(f.value) }))}
        />
      )}
      {picking === 'date' && (
        <ActionSheet
          title={t('Date format')}
          testId="date-format-sheet"
          onClose={() => setPicking(null)}
          actions={dateFormats.map(f => ({ key: f.value, label: f.label, selected: f.value === date.value, onSelect: () => setDateFormat(f.value) }))}
        />
      )}
      {picking === 'week' && (
        <ActionSheet
          title={t('First day of the week')}
          testId="week-start-sheet"
          onClose={() => setPicking(null)}
          actions={Object.entries(days).map(([idx, name]) => ({ key: idx, label: name, selected: idx === day, onSelect: () => setFirstDay(idx) }))}
        />
      )}
    </Screen>
  );
}

export function BudgetTypeScreen() {
  const { t } = useTranslation();
  const [budgetType = 'envelope', setBudgetType] = useSyncedPref('budgetType');
  const [asking, setAsking] = useState(false);
  const [switching, setSwitching] = useState(false);
  const showError = useShowError();
  const tracking = budgetType === 'tracking';
  const next = tracking ? 'envelope' : 'tracking';

  const onSwitch = async () => {
    setSwitching(true);
    try {
      setBudgetType(next);
      // Recalculate, as Actual does, so every month follows the new type.
      await send('reset-budget-cache');
      setAsking(false);
    } catch (e) {
      showError(t('The budget type couldn’t be changed.'), e);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <Screen testId="budget-type-screen" header={<Header back backLabel={t('Settings')} title={t('Budget type')} />}>
      <Section title={t('This budget')}>
        <ListRow
          title={tracking ? t('Tracking') : t('Envelope')}
          subtitle={tracking ? t('A plan for each category, compared with what you spend') : t('Every dollar has a job, and what’s left carries over')}
          testId="budget-type-current"
        />
      </Section>
      <div className="s-budget-type-about">
        <p>{t('Envelope gives every dollar a job, and what’s left in a category carries into next month.')}</p>
        <p>{t('Tracking sets a plan for each category and compares it with what you spent. Balances start fresh each month, and there’s no To budget to assign.')}</p>
        <Button variant="secondary" onClick={() => setAsking(true)} data-testid="budget-type-switch">
          {tracking ? t('Switch to envelope') : t('Switch to tracking')}
        </Button>
      </div>

      {asking && (
        <Sheet title={tracking ? t('Switch to envelope?') : t('Switch to tracking?')} onClose={() => setAsking(false)} testId="budget-type-confirm">
          <div className="s-confirm-body">
            <p>{t('This changes the budget on every phone and computer that opens it. You can switch back later.')}</p>
            <Button variant="primary" onClick={() => void onSwitch()} disabled={switching} data-testid="budget-type-confirm-switch">
              {switching ? t('Switching…') : tracking ? t('Switch to envelope') : t('Switch to tracking')}
            </Button>
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {tracking ? t('Keep tracking') : t('Keep envelope')}
            </Button>
          </div>
        </Sheet>
      )}
    </Screen>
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

export function SignInMethodScreen() {
  const { t } = useTranslation();
  return (
    <ActualSetting title={t('Sign-in method')} testId="sign-in-method-screen" back={t('More')}>
      <AuthSettings />
    </ActualSetting>
  );
}

export function ApiKeysScreen() {
  const { t } = useTranslation();
  const serverURL = useServerURL();
  const [fileId] = useMetadataPref('cloudFileId');
  return (
    <ActualSetting title={t('API keys')} testId="api-keys-screen" back={t('More')}>
      {isActualServer(serverURL) && fileId ? (
        <ApiKeys key={`${serverURL}:${fileId}`} fileId={fileId} />
      ) : (
        <p className="s-hint">{t('API keys need a budget that syncs with your server.')}</p>
      )}
    </ActualSetting>
  );
}
