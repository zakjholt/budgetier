// Settings › Where this budget lives: on this device (a file in the app's
// own folder on the phone apps), on an Actual server, or in a folder the
// person picked (iCloud Drive, a folder on the phone). Moving it is always a copy that opens in its place: the budget it
// came from stays as it was, so nothing is lost and they can go back to it.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Capacitor } from '@capacitor/core';

import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { canPickFolder, currentFolder } from '../../storage/nativeFolder';
import type { PickedFolder } from '../../storage/nativeFolder';
import { useBudgetHome, useBudgetHomeActions, useDriveAvailable, useHasActualServer } from '../../storage/useBudgetHome';
import { useShowError } from '../../ui/errors';
import { Button, Header, ListRow, Loading, Screen, Section } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

type Move = 'to-folder' | 'to-drive' | 'to-phone' | 'to-server';

export function BudgetHomeScreen() {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const showError = useShowError();
  const where = useBudgetHome();
  const serverURL = useServerURL();
  const hasServer = useHasActualServer();
  const actions = useBudgetHomeActions();
  const [budgetId] = useMetadataPref('id');
  const [budgetName] = useMetadataPref('budgetName');
  const [folder, setFolder] = useState<PickedFolder | null>(null);
  const [asking, setAsking] = useState<Move | null>(null);
  const [moving, setMoving] = useState(false);
  const folders = canPickFolder();
  const drive = useDriveAvailable();

  useEffect(() => {
    if (folders) void currentFolder().then(setFolder, () => undefined);
  }, [folders, where]);

  if (!where || !budgetId) return <Loading />;

  const folderName = folder?.picked ? folder.name ?? t('your folder') : t('your folder');
  const ios = Capacitor.getPlatform() === 'ios';
  const lead =
    where === 'folder'
      ? t('In {{folder}}. Each phone that opens it from this folder stays in step, and the folder keeps a full copy.', { folder: folderName })
      : where === 'drive'
        ? t('In the Budgetier folder in your Google Drive. Each device that opens it from Google Drive stays in step, and Drive keeps a full copy.')
      : where === 'server'
        ? t('On your Actual server, {{server}}.', { server: (serverURL ?? '').replace(/^https?:\/\//, '') })
        : where === 'device'
          ? ios
            ? t('On this iPhone, saved as a file that iOS keeps when space is low and includes in your iPhone backups. To share it with another phone, copy it into a folder such as iCloud Drive.')
            : t('On this phone, saved as a file in Budgetier’s storage. It goes if the app is removed, so copying it into a folder you back up keeps a spare.')
          : t('On this device only. It isn’t kept anywhere else, so if this device is lost or the app is removed, it goes too.');

  const moves: Record<Move, { title: string; about: string; button: string; label: string }> = {
    'to-folder': {
      title: t('Copy it into a folder'),
      about:
        where === 'server'
          ? t('Makes a copy of this budget in a folder you pick, such as iCloud Drive, and opens the copy. The budget on your server stays as it is, so you can go back to it.')
          : t('Makes a copy of this budget in a folder you pick, such as iCloud Drive, and opens the copy. The budget on this device stays as it is, so you can go back to it.'),
      button: t('Pick a folder and copy'),
      label: t('folder'),
    },
    'to-drive': {
      title: t('Copy it to Google Drive'),
      about: t('Makes a copy of this budget in a Budgetier folder in your Google Drive and opens the copy. Budgetier can only see the files it makes there. This budget stays as it is.'),
      button: t('Sign in and copy'),
      label: t('Google Drive'),
    },
    'to-phone': {
      title: t('Copy it to this device'),
      about:
        where === 'server'
          ? t('Makes a copy that stays on this device and opens it. The budget on your server stays as it is.')
          : where === 'drive'
            ? t('Makes a copy that stays on this device and opens it. The budget in Google Drive stays as it is.')
            : t('Makes a copy that stays on this device and opens it. The budget in the folder stays as it is.'),
      button: t('Copy to this device'),
      label: t('this device'),
    },
    'to-server': {
      title: t('Copy it to your Actual server'),
      about: t('Makes a copy on your Actual server and opens it. This budget stays as it is.'),
      button: t('Copy to the server'),
      label: t('server'),
    },
  };

  const server: Move[] = hasServer ? ['to-server'] : [];
  const toFolder: Move[] = folders ? ['to-folder'] : [];
  const toDrive: Move[] = drive ? ['to-drive'] : [];
  const shown: Move[] =
    where === 'folder'
      ? ['to-phone', ...toDrive, ...server]
      : where === 'drive'
        ? ['to-phone', ...toFolder, ...server]
        : where === 'device'
          ? [...toFolder, ...toDrive, ...server]
          : where === 'server'
            ? [...toFolder, ...toDrive, ...(folders ? (['to-phone'] as Move[]) : [])]
            : [...toFolder, ...toDrive];

  const onMove = async (move: Move) => {
    setMoving(true);
    try {
      const budget = { id: budgetId, name: budgetName || t('Budget') };
      const { label } = moves[move];
      const id =
        move === 'to-folder'
          ? await actions.copyIntoFolder(budget, label)
          : move === 'to-drive'
            ? await actions.copyIntoDrive(budget, label)
            : move === 'to-phone'
            ? await actions.copyToPhone(budget, label)
            : await actions.copyToServer(budget, label);
      setAsking(null);
      if (id) {
        dispatch(
          addNotification({
            notification: {
              type: 'message',
              message: t('This is the copy. The budget it came from is still in your budget list, unchanged.'),
            },
          }),
        );
      }
    } catch (e) {
      showError(t('The copy didn’t finish. Your budget is unchanged.'), e);
    } finally {
      setMoving(false);
    }
  };

  return (
    <Screen testId="budget-home-screen" header={<Header back backLabel={t('Settings')} title={t('Where this budget lives')} />}>
      <p className="s-hint s-settings-hint" data-testid="budget-home-where">
        {lead}
      </p>
      {shown.length > 0 && (
        <Section>
          {shown.map(move => (
            <ListRow
              key={move}
              title={moves[move].title}
              subtitle={moves[move].about}
              onClick={() => setAsking(move)}
              chevron
              testId={`budget-home-${move}`}
            />
          ))}
        </Section>
      )}
      {asking && (
        <Sheet title={moves[asking].title} onClose={() => setAsking(null)} testId="budget-home-confirm">
          <div className="s-confirm-body">
            <p>{moves[asking].about}</p>
            <Button variant="primary" block busy={moving} onClick={() => void onMove(asking)} data-testid="budget-home-run">
              {moves[asking].button}
            </Button>
            <Button variant="secondary" block onClick={() => setAsking(null)}>
              {t('Cancel')}
            </Button>
          </div>
        </Sheet>
      )}
    </Screen>
  );
}
