// Reading the text on a photo, on the phone itself: Google's ML Kit on
// Android and Apple's Vision on iPhone, through the app's own TextReader
// plugin. Nothing leaves the phone. Elsewhere (the web) there's no reader,
// and the person types the details in.
import { Capacitor, registerPlugin } from '@capacitor/core';

import { toBase64 } from './photos';
import type { TextLine } from './parseScan';

type TextReaderPlugin = {
  read(options: { image: string }): Promise<{ lines: TextLine[] }>;
  /** Deletes the camera's own copies of photos taken for the app (Android). */
  cleanup(): Promise<void>;
};

const Native = registerPlugin<TextReaderPlugin>('TextReader');

type Reader = (photo: Blob) => Promise<TextLine[]>;
let override: Reader | null = null;

/** For tests: read photos with this instead of the phone. */
export function setTextReader(reader: Reader | null) {
  override = reader;
}

export function canReadText() {
  return !!override || (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('TextReader'));
}

export async function readText(photo: Blob): Promise<TextLine[]> {
  if (override) return override(photo);
  const { lines } = await Native.read({ image: await toBase64(photo) });
  void Native.cleanup().catch(() => undefined);
  return lines ?? [];
}
