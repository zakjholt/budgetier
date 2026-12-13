// Small taps from the phone's vibration motor, so taps and changes are felt
// as well as seen. On Android they go through the system's own haptic
// feedback (which follows the phone's "touch feedback" setting and needs no
// vibrate permission); on iPhone through the Taptic Engine. Nothing happens
// in a browser.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

export type HapticKind =
  /** A light tap: a button that starts something, like Add. */
  | 'tap'
  /** A selection changed: a tab, a toggle, a picked option. */
  | 'tick'
  /** Something saved or done. */
  | 'confirm'
  /** Something was refused or failed. */
  | 'reject'
  /** A long press opened a menu or selection. */
  | 'longPress';

const Native = registerPlugin<Record<HapticKind, () => Promise<void>>>('ActualHaptics');

function quietly(action: () => Promise<unknown>) {
  // A phone without a vibration motor must never show an error for this.
  action().catch(() => undefined);
}

export function haptic(kind: HapticKind) {
  const platform = Capacitor.getPlatform();
  if (platform === 'android') {
    quietly(() => Native[kind]());
  } else if (platform === 'ios') {
    switch (kind) {
      case 'tap':
        quietly(() => Haptics.impact({ style: ImpactStyle.Light }));
        break;
      case 'tick':
        quietly(() => Haptics.selectionChanged());
        break;
      case 'confirm':
        quietly(() => Haptics.notification({ type: NotificationType.Success }));
        break;
      case 'reject':
        quietly(() => Haptics.notification({ type: NotificationType.Error }));
        break;
      case 'longPress':
        quietly(() => Haptics.impact({ style: ImpactStyle.Medium }));
        break;
    }
  }
}
