// The phone apps' own SecretStore plugin: small secrets (API keys) kept in the
// iOS Keychain or encrypted with an Android Keystore key, out of the web
// view's storage. Registered once here, for everything that keeps a key.
import { Capacitor, registerPlugin } from '@capacitor/core';

type SecretStorePlugin = {
  get(options: { key: string }): Promise<{ value?: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
};

export const SecretStore = registerPlugin<SecretStorePlugin>('SecretStore');

/** Whether this is a phone app that has the SecretStore plugin. */
export function hasSecretStore() {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('SecretStore');
}
