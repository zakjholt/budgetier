// budgetHome.ts wired to the running app: the engine's handlers, the
// worker's storage commands, the phone's folder plugin.
import { send } from '@actual-app/core/platform/client/connection';

import { storageCommand } from './bridge';
import type { HomeDeps } from './budgetHome';
import { deviceName } from './device';
import { connectDrive, driveConnected } from './driveAuth';
import { canPickFolder, currentFolder, pickFolder } from './nativeFolder';

export function appHomeDeps(): HomeDeps {
  return {
    send: send as unknown as HomeDeps['send'],
    storage: storageCommand,
    currentFolder,
    pickFolder,
    device: deviceName(),
    hasDeviceFolder: canPickFolder(),
    drive: { connected: driveConnected, connect: connectDrive },
  };
}
