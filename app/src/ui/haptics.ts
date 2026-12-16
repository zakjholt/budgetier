// Small taps from the phone's vibration motor, so taps and changes are felt
// as well as seen. On Android they go through the system's own haptic
// feedback (which follows the phone's "touch feedback" setting and needs no
// vibrate permission); on iPhone through the Taptic Engine. In the web app,
// browsers that allow it (Chrome on Android) give short vibrations instead;
// iPhone browsers don't allow them, so nothing happens there.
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

/** Vibration lengths in milliseconds for browsers, kept as short as the phone app's taps. */
export const WEB_PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 8,
  tick: 5,
  confirm: [10, 50, 14],
  reject: [18, 60, 18],
  longPress: 16,
};

export function haptic(kind: HapticKind) {
  const platform = Capacitor.getPlatform();
  if (platform === 'web') {
    // Calling vibrate before the first touch only logs a warning, and a
    // browser without it simply has nothing to call.
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(WEB_PATTERNS[kind]);
      } catch {
        // Some browsers refuse vibration in a frame or in the background.
      }
    }
  } else if (platform === 'android') {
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
