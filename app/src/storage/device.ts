// A name for this phone in a shared folder: each phone writes its changes
// under its own name, so two phones never write the same file.
const DEVICE_KEY = 'budgetier.storage.device';

export function deviceName(): string {
  try {
    const saved = localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    const kind = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'Device';
    const name = `${kind}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    localStorage.setItem(DEVICE_KEY, name);
    return name;
  } catch {
    return 'Device';
  }
}
