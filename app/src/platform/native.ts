// Bridges to the native shell (Capacitor) when the app runs on a phone.
type CapacitorGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
};

export function isNative(): boolean {
  const cap = (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

export async function saveFileNative(contents: BlobPart, filename: string) {
  // Uses the same helper as Actual's own phone apps (share sheet).
  const mod = await import(
    '@actual-app/web/src/util/saveFileInNativeApp'
  );
  return mod.saveFileInNativeApp(contents as never, filename);
}
