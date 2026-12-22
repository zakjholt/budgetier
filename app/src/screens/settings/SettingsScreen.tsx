// One plain Settings screen: every choice in one list, split by who it
// reaches. This phone's rows (look, hide amounts, app lock, language) stay on
// this phone; number format, budget type and early features are saved in the
// budget, so every device that opens it changes too. Each row opens that exact
// setting. Records you keep adding to (bills, rules, payees, connections) and
// the server's own settings live in More, not here. Actual's own settings
// pages are not linked: each of their settings has a home here or in More.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import { numberFormats } from '@actual-app/core/shared/util';

import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { useGlobalPref } from '@actual-app/web/src/hooks/useGlobalPref';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { availableLanguages, setI18NextLanguage } from '@actual-app/web/src/i18n';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';
import { getAppLockStatus, isAppLockSupported, setAppLockEnabled, type AppLockStatus } from '@actual-app/web/src/util/appLock';

import { useBudgetHome } from '../../storage/useBudgetHome';
import { useShowError } from '../../ui/errors';
import { Header, ListRow, Screen, Section } from '../../ui/kit';
import { ActionSheet } from '../../ui/Sheet';

import { useAppearanceLabel } from './AppearanceScreen';
import { useEarlyFeaturesOn } from './EarlyFeaturesScreen';
import { useHideAmounts } from './hideAmounts';

export function OnOff({ on }: { on: boolean }) {
  const { t } = useTranslation();
  return <span className={on ? 't-volt s-label' : 't-dim s-label'}>{on ? t('On') : t('Off')}</span>;
}

const lastBackupKey = (budgetId: string) => `budgetier.lastBackup.${budgetId}`;

function AppLockRow() {
  const { t } = useTranslation();
  const showError = useShowError();
  const [status, setStatus] = useState<AppLockStatus | null>(null);
  const supported = isAppLockSupported();

  useEffect(() => {
    if (supported) void getAppLockStatus().then(setStatus, () => setStatus(null));
  }, [supported]);

  if (!supported || !status) return null;
  const subtitle = !status.isAvailable
    ? t('Set a passcode on this phone first')
    : status.biometry === 'faceId'
      ? t('Face ID or your passcode to open Budgetier')
      : status.biometry === 'touchId'
        ? t('Touch ID or your passcode to open Budgetier')
        : status.biometry === 'none'
          ? t('Your phone’s passcode to open Budgetier')
          : t('Your fingerprint, face or passcode to open Budgetier');

  const onToggle = async () => {
    try {
      setStatus(await setAppLockEnabled(!status.isEnabled, status.isEnabled ? t('Turn off app lock') : t('Turn on app lock')));
    } catch (e) {
      showError(t('App lock couldn’t be changed.'), e);
    }
  };

  return (
    <ListRow
      icon="lock"
      title={t('App lock')}
      subtitle={subtitle}
      right={<OnOff on={status.isEnabled} />}
      onClick={status.isAvailable || status.isEnabled ? () => void onToggle() : undefined}
      testId="app-lock"
    />
  );
}

function LanguageRow() {
  const { t } = useTranslation();
  const [language, setLanguage] = useGlobalPref('language');
  const [picking, setPicking] = useState(false);
  // No translations ship with the app yet, so there is nothing to pick.
  if (availableLanguages.length === 0) return null;
  const name = (lang: string) => new Intl.DisplayNames([lang], { type: 'language' }).of(lang) || lang;
  return (
    <>
      <ListRow
        icon="globe"
        title={t('Language')}
        right={<span className="t-dim s-label">{language ? name(language) : t('Phone’s language')}</span>}
        onClick={() => setPicking(true)}
        chevron
        testId="nav-language"
      />
      {picking && (
        <ActionSheet
          title={t('Language')}
          onClose={() => setPicking(false)}
          actions={[
            { key: 'system', label: t('Phone’s language'), selected: !language, onSelect: () => (setLanguage(''), setI18NextLanguage('')) },
            ...availableLanguages.map(lang => ({ key: lang, label: name(lang), selected: lang === language, onSelect: () => (setLanguage(lang), setI18NextLanguage(lang)) })),
          ]}
        />
      )}
    </>
  );
}

export function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [budgetName] = useMetadataPref('budgetName');
  const [budgetId] = useMetadataPref('id');
  const [privacyOn, setPrivacy] = useHideAmounts();
  const [hideFraction] = useSyncedPref('hideFraction');
  const [numberFormat] = useSyncedPref('numberFormat');
  const [budgetType] = useSyncedPref('budgetType');
  const [encryptKeyId] = useMetadataPref('encryptKeyId');
  const [groupId] = useMetadataPref('groupId');
  const serverURL = useServerURL();
  const home = useBudgetHome();
  const [exporting, setExporting] = useState(false);
  const [lastBackup, setLastBackup] = useState(() => (budgetId ? localStorage.getItem(lastBackupKey(budgetId)) : null));
  const appearance = useAppearanceLabel();
  const earlyOn = useEarlyFeaturesOn();
  const decimalsHidden = String(hideFraction) === 'true';
  const format = numberFormats.find(f => f.value === (numberFormat || 'comma-dot')) ?? numberFormats[0];
  const formatLabel = decimalsHidden ? format.labelNoFraction : format.label;
  const canEncrypt = Boolean(serverURL && groupId);

  const onExport = async () => {
    setExporting(true);
    try {
      const response = (await send('export-budget')) as { data?: Buffer; error?: string };
      if (response.error) {
        dispatch(addNotification({ notification: { type: 'error', message: t('Backup failed: {{error}}', { error: response.error }) } }));
      } else if (response.data) {
        const now = new Date();
        await window.Actual.saveFile(response.data, `${now.toISOString().slice(0, 10)}-${budgetName || 'budget'}.zip`, t('Back up budget'));
        if (budgetId) localStorage.setItem(lastBackupKey(budgetId), now.toISOString());
        setLastBackup(now.toISOString());
        dispatch(addNotification({ notification: { type: 'message', message: t('Backup saved. To restore it, choose Import a budget on the budget list.') } }));
      }
    } finally {
      setExporting(false);
    }
  };

  const backupLine = lastBackup
    ? t('Last backed up {{date}}', { date: new Date(lastBackup).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' }) })
    : t('A zip file you can import into any Actual');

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
        <ListRow
          icon={privacyOn ? 'eyeOff' : 'eye'}
          title={t('Hide amounts')}
          subtitle={t('Blur every amount on this phone')}
          right={<OnOff on={privacyOn} />}
          onClick={() => setPrivacy(!privacyOn)}
          testId="privacy-mode"
        />
        <AppLockRow />
        <LanguageRow />
      </Section>
      <p className="s-hint s-settings-hint">{t('Only this phone. Anyone else using this budget keeps their own.')}</p>

      <Section title={t('Everyone using this budget')}>
        <ListRow
          icon="sliders"
          title={t('Number and date format')}
          subtitle={t('Separators, cents, dates and the first day of the week')}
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
        <ListRow
          icon="flask"
          title={t('Early features')}
          subtitle={t('Report cards and formulas Actual is still testing')}
          right={<span className="t-dim s-label">{earlyOn > 0 ? t('{{count}} on', { count: earlyOn }) : t('None on')}</span>}
          onClick={() => navigate('/preferences/early')}
          chevron
          testId="nav-early"
        />
      </Section>
      <p className="s-hint s-settings-hint">{t('Saved in the budget, so every phone and computer that opens it changes too.')}</p>

      <Section title={t('Safety')}>
        <ListRow
          icon={home === 'folder' ? 'cloud' : home === 'server' ? 'server' : 'device'}
          title={t('Where this budget lives')}
          subtitle={
            home === 'folder'
              ? t('In a folder you picked')
              : home === 'drive'
                ? t('In your Google Drive')
              : home === 'server'
                ? t('On your Actual server')
                : home === 'device'
                  ? t('On this device, saved as a file')
                  : t('On this device only')
          }
          onClick={() => navigate('/preferences/home')}
          chevron
          testId="nav-budget-home"
        />
        <ListRow icon="download" title={exporting ? t('Backing up…') : t('Back up')} subtitle={backupLine} onClick={() => void onExport()} testId="export-budget" />
        <ListRow
          icon="lock"
          title={t('Encryption')}
          subtitle={canEncrypt ? t('Set or change your budget’s password') : t('Needs a server or a folder. This budget is only on this device.')}
          right={canEncrypt ? <OnOff on={Boolean(encryptKeyId)} /> : <span className="t-dim s-label">{t('Not available')}</span>}
          onClick={canEncrypt ? () => navigate('/preferences/encryption') : undefined}
          chevron={canEncrypt}
          testId="nav-encryption"
        />
      </Section>

      <Section title={t('Help')}>
        <ListRow
          icon="info"
          title={t('About and repair')}
          subtitle={t('Version, budget IDs, and fixes for rare problems')}
          onClick={() => navigate('/preferences/about')}
          chevron
          testId="nav-about"
        />
      </Section>
    </Screen>
  );
}
