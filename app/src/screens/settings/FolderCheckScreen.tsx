// Settings › About and repair › Folder check: picks a folder for budget
// files and tries, on this phone, everything a folder budget needs from it.
// It keeps a small practice budget in "budgetier-folder-check" inside the
// folder; the real budget isn't touched. Run on two phones that share a
// folder, each one lists the other.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { CheckResult } from '../../storage/check';
import { checkPickedFolder } from '../../storage/bridge';
import { canPickFolder, currentFolder, pickFolder } from '../../storage/nativeFolder';
import type { PickedFolder } from '../../storage/nativeFolder';
import { useShowError } from '../../ui/errors';
import { Icon } from '../../ui/icons';
import { Button, Header, ListRow, Screen, Section } from '../../ui/kit';

const DEVICE_KEY = 'budgetier.storage.device';

/** A name for this phone in the folder, kept with the app. */
export function deviceName(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
    const ua = navigator.userAgent;
    const kind = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'Device';
    const name = `${kind}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    localStorage.setItem(DEVICE_KEY, name);
    return name;
  } catch {
    return 'Device';
  }
}

export function FolderCheckScreen() {
  const { t } = useTranslation();
  const showError = useShowError();
  const [folder, setFolder] = useState<PickedFolder | null>(null);
  const [picking, setPicking] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const available = canPickFolder();

  useEffect(() => {
    if (available) void currentFolder().then(setFolder, () => setFolder({ picked: false }));
  }, [available]);

  const onPick = async () => {
    setPicking(true);
    try {
      const picked = await pickFolder();
      if (!picked.cancelled) {
        setFolder(picked);
        setResult(null);
      }
    } catch (e) {
      showError(t('That folder can’t be used.'), e);
    } finally {
      setPicking(false);
    }
  };

  const onRun = async () => {
    setRunning(true);
    try {
      setResult(await checkPickedFolder(deviceName()));
    } catch (e) {
      showError(t('The folder check didn’t finish.'), e);
    } finally {
      setRunning(false);
    }
  };

  const ready = !!folder?.picked && folder.canUse !== false;

  return (
    <Screen testId="folder-check-screen" header={<Header back backLabel={t('About and repair')} title={t('Folder check')} />}>
      <p className="s-hint s-settings-hint">
        {t('Tries keeping a budget in a folder you pick, such as iCloud Drive or a folder on this phone. Your budget isn’t touched.')}
      </p>

      {!available ? (
        <p className="s-hint s-settings-hint" data-testid="folder-check-unavailable">
          {t('Folder budgets need the Android or iPhone app.')}
        </p>
      ) : (
        <>
          <Section title={t('Folder')}>
            <ListRow
              title={folder?.picked ? folder.name ?? t('Folder') : t('No folder picked')}
              subtitle={folder?.picked ? (folder.canUse === false ? t('Pick it again to keep using it.') : t('Kept, also after the app restarts.')) : undefined}
              testId="folder-check-folder"
            />
          </Section>
          <div className="s-confirm-body">
            <Button variant={ready ? 'secondary' : 'primary'} block busy={picking} onClick={() => void onPick()} data-testid="folder-check-pick">
              {folder?.picked ? t('Pick another folder') : t('Pick a folder')}
            </Button>
            <Button variant="primary" block busy={running} disabled={!ready} onClick={() => void onRun()} data-testid="folder-check-run">
              {t('Run the check')}
            </Button>
          </div>

          {result && (
            <>
              <Section title={result.ok ? t('Everything worked') : t('Something didn’t work')}>
                {result.steps.map(step => (
                  <ListRow
                    key={step.label}
                    title={step.label}
                    subtitle={step.detail}
                    right={<Icon name={step.ok ? 'check' : 'alert'} size={18} />}
                    danger={!step.ok}
                    testId="folder-check-step"
                  />
                ))}
              </Section>
              <p className="s-hint s-settings-hint" data-testid="folder-check-devices">
                {result.otherDevices.length > 0
                  ? t('Changes from other phones in this folder: {{names}}.', { names: result.otherDevices.join(', ') })
                  : t('No other phone has used this folder yet. Run the check on a second phone with the same folder, then run it here again.')}
              </p>
            </>
          )}
        </>
      )}
    </Screen>
  );
}
