// One plain Settings screen: choices you set once, in everyday words, split by
// what they reach. This phone's look stays on this phone; hide amounts, number
// format and budget type are saved in the budget, so every device that opens
// it changes too. Each row opens that exact setting. Records you keep adding
// to (bills, rules, payees, connections) live in More, not here.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import { numberFormats } from '@actual-app/core/shared/util';

import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { useDispatch } from '@actual-app/web/src/redux';

import { Header, ListRow, Screen, Section } from '../../ui/kit';

import { useAppearanceLabel } from './AppearanceScreen';

export function OnOff({ on }: { on: boolean }) {
  const { t } = useTranslation();
  return <span className={on ? 't-volt s-label' : 't-dim s-label'}>{on ? t('On') : t('Off')}</span>;
}

export function SettingsScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [budgetName] = useMetadataPref('budgetName');
  const [privacy, setPrivacy] = useSyncedPref('isPrivacyEnabled');
  const [hideFraction, setHideFraction] = useSyncedPref('hideFraction');
  const [numberFormat] = useSyncedPref('numberFormat');
  const [budgetType] = useSyncedPref('budgetType');
  const [encryptKeyId] = useMetadataPref('encryptKeyId');
  const [groupId] = useMetadataPref('groupId');
  const serverURL = useServerURL();
  const [exporting, setExporting] = useState(false);
  const appearance = useAppearanceLabel();
  const privacyOn = String(privacy) === 'true';
  const decimalsHidden = String(hideFraction) === 'true';
  const format = numberFormats.find(f => f.value === (numberFormat || 'comma-dot')) ?? numberFormats[0];
  const formatLabel = decimalsHidden ? format.labelNoFraction : format.label;

  const onExport = async () => {
    setExporting(true);
    try {
      const response = (await send('export-budget')) as { data?: Buffer; error?: string };
      if (response.error) {
        dispatch(addNotification({ notification: { type: 'error', message: t('Backup failed: {{error}}', { error: response.error }) } }));
      } else if (response.data) {
        const date = new Date().toISOString().slice(0, 10);
        await window.Actual.saveFile(response.data, `${date}-${budgetName || 'budget'}.zip`, t('Back up budget'));
      }
    } finally {
      setExporting(false);
    }
  };

  return (
    <Screen testId="settings-screen" header={<Header back backLabel={t('More')} title={t('Settings')} />}>
      <Section title={t('This phone')}>
        <ListRow
          icon="palette"
          title={t('Appearance')}
          subtitle={t('Theme, light or dark')}
          right={<span className="t-dim s-label">{appearance}</span>}
          onClick={() => navigate('/preferences/appearance')}
          chevron
          testId="nav-appearance"
        />
      </Section>
      <p className="s-hint s-settings-hint">{t('Only this phone. Anyone else using this budget keeps their own.')}</p>

      <Section title={t('Everyone using this budget')}>
        <ListRow
          icon={privacyOn ? 'eyeOff' : 'eye'}
          title={t('Hide amounts')}
          subtitle={t('Blur amounts until you tap them')}
          right={<OnOff on={privacyOn} />}
          onClick={() => setPrivacy(privacyOn ? 'false' : 'true')}
          testId="privacy-mode"
        />
        <ListRow
          icon="sliders"
          title={t('Hide cents')}
          subtitle={t('Show whole amounts only')}
          right={<OnOff on={decimalsHidden} />}
          onClick={() => setHideFraction(decimalsHidden ? 'false' : 'true')}
          testId="hide-fraction"
        />
        <ListRow
          icon="settings"
          title={t('Number and date format')}
          subtitle={t('Separators, dates and the first day of the week')}
          right={<span className="t-dim s-label">{formatLabel}</span>}
          onClick={() => navigate('/preferences/format')}
          chevron
          testId="nav-format"
        />
        <ListRow
          icon="budget"
          title={t('Budget type')}
          subtitle={t('Envelope or tracking')}
          right={<span className="t-dim s-label">{budgetType === 'tracking' ? t('Tracking') : t('Envelope')}</span>}
          onClick={() => navigate('/preferences/budget-type')}
          chevron
          testId="nav-budget-type"
        />
      </Section>
      <p className="s-hint s-settings-hint">{t('Saved in the budget, so every phone and computer that opens it changes too.')}</p>

      <Section title={t('Safety')}>
        <ListRow
          icon="download"
          title={exporting ? t('Backing up…') : t('Back up')}
          subtitle={t('A zip file you can import into any Actual')}
          onClick={() => void onExport()}
          testId="export-budget"
        />
        {serverURL && groupId && (
          <ListRow
            icon="lock"
            title={t('Encryption')}
            subtitle={t('Set or change your budget’s password')}
            right={<OnOff on={Boolean(encryptKeyId)} />}
            onClick={() => navigate('/preferences/encryption')}
            chevron
            testId="nav-encryption"
          />
        )}
      </Section>

      <Section>
        <ListRow
          icon="more"
          title={t('All of Actual’s settings')}
          subtitle={t('Language, app lock, repair and experiments')}
          onClick={() => navigate('/settings')}
          chevron
          testId="nav-actual-settings"
        />
      </Section>
    </Screen>
  );
}
