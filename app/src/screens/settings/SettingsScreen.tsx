// One plain Settings screen: the switches people change, in everyday words,
// with a link to Actual's full settings for everything else.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';

import { useMultiuserEnabled } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { Header, ListRow, Screen, Section } from '../../ui/kit';

import { useAppearanceLabel } from './AppearanceScreen';

function OnOff({ on }: { on: boolean }) {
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
  const [budgetType] = useSyncedPref('budgetType');
  const multiuser = useMultiuserEnabled();
  const [exporting, setExporting] = useState(false);
  const appearance = useAppearanceLabel();
  const privacyOn = String(privacy) === 'true';
  const decimalsHidden = String(hideFraction) === 'true';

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
      <Section title={t('Display')}>
        <ListRow
          icon="palette"
          title={t('Appearance')}
          subtitle={t('Theme, light or dark')}
          right={<span className="t-dim s-label">{appearance}</span>}
          onClick={() => navigate('/preferences/appearance')}
          chevron
          testId="nav-appearance"
        />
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
        <ListRow icon="settings" title={t('Currency and number format')} onClick={() => navigate('/settings')} chevron />
      </Section>

      <Section title={t('Budget')}>
        <ListRow
          icon="budget"
          title={t('Budget type')}
          right={<span className="t-dim s-label">{budgetType === 'tracking' ? t('Tracking') : t('Envelope')}</span>}
          onClick={() => navigate('/settings')}
          chevron
        />
        <ListRow icon="grip" title={t('Reorder categories')} onClick={() => navigate('/reorder/categories')} chevron testId="nav-reorder-categories" />
        <ListRow icon="grip" title={t('Reorder accounts')} onClick={() => navigate('/reorder/accounts')} chevron testId="nav-reorder-accounts" />
        <ListRow icon="tag" title={t('Tags')} onClick={() => navigate('/tags')} chevron testId="nav-tags" />
      </Section>

      <Section title={t('Safety')}>
        <ListRow
          icon="download"
          title={exporting ? t('Backing up…') : t('Back up')}
          subtitle={t('A zip file you can import into any Actual')}
          onClick={() => void onExport()}
          testId="export-budget"
        />
        <ListRow icon="lock" title={t('Encryption')} subtitle={t('Set or change your budget’s password')} onClick={() => navigate('/settings')} chevron />
      </Section>

      {multiuser && (
        <Section title={t('People')}>
          <ListRow icon="user" title={t('Users')} onClick={() => navigate('/user-directory')} chevron />
          <ListRow icon="key" title={t('Who can open this budget')} onClick={() => navigate('/user-access')} chevron />
        </Section>
      )}

      <Section>
        <ListRow icon="more" title={t('All of Actual’s settings')} onClick={() => navigate('/settings')} chevron testId="nav-actual-settings" />
      </Section>
    </Screen>
  );
}
