import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { createBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useServerURL, useSetServerURL } from '@actual-app/web/src/components/ServerContext';
import { useDispatch } from '@actual-app/web/src/redux';
import { loggedIn, signOut } from '@actual-app/web/src/users/usersSlice';

import { Button, Field, Input } from '../../ui/kit';

// Budgetier's "Rising b": a lime b with an orange signal dot, on the
// same 100-unit grid as the app icon.
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="s-brand-mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <rect width="100" height="100" rx="23" fill="var(--panel)" />
      <g transform="translate(-5 1)">
        <path d="M36 22V76" stroke="var(--volt)" strokeWidth="10" strokeLinecap="round" />
        <path
          d="M36 44h12a16 16 0 0 1 0 32H36"
          fill="none"
          stroke="var(--volt)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="73" cy="27" r="6" fill="var(--flare)" />
      </g>
    </svg>
  );
}

export function Brand() {
  return (
    <div className="s-brand">
      <BrandMark /> Budgetier
    </div>
  );
}

export function ServerSetup({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const currentUrl = useServerURL();
  const setServerUrl = useSetServerURL();
  const [url, setUrl] = useState(currentUrl || '');
  const [busy, setBusy] = useState<null | 'connect' | 'local' | 'demo'>(null);
  const [error, setError] = useState<string | null>(null);

  async function onConnect(event?: React.FormEvent) {
    event?.preventDefault();
    if (!url.trim() || busy) return;
    setBusy('connect');
    setError(null);
    let httpUrl = url.trim();
    if (!/^https?:\/\//.test(httpUrl)) httpUrl = 'https://' + httpUrl;
    const { error } = await setServerUrl(httpUrl);
    setUrl(httpUrl);
    setBusy(null);
    if (error) {
      setError(
        error === 'network-failure'
          ? t("Budgetier couldn't reach that address. Check it, and that the server is running with HTTPS.")
          : t("That address doesn't look like an Actual server."),
      );
      return;
    }
    await dispatch(signOut());
    onDone();
  }

  async function onLocal() {
    setBusy('local');
    await setServerUrl(null as unknown as string);
    await dispatch(loggedIn());
    setBusy(null);
    onDone();
  }

  async function onDemo() {
    setBusy('demo');
    await setServerUrl(null as unknown as string);
    await dispatch(loggedIn());
    await dispatch(createBudget({ demoMode: true }));
    setBusy(null);
  }

  return (
    <form className="s-onboard" onSubmit={onConnect} data-testid="server-setup">
      <Brand />
      <h2>{t('Connect to your Actual server')}</h2>
      <p>
        {t(
          'Budgetier works with your own Actual Budget sync server, so your budget stays in sync with desktop Actual. Enter the address you use to open Actual.',
        )}
      </p>
      <Field label={t('Server address')} error={error}>
        <Input
          type="url"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="https://actual.example.com"
          value={url}
          onChange={e => setUrl(e.target.value)}
          aria-label={t('Server address')}
        />
      </Field>
      <Button type="submit" variant="primary" block busy={busy === 'connect'} disabled={!url.trim()}>
        {t('Connect')}
      </Button>
      <div className="s-spacer" />
      <div className="s-stack">
        <Button block onClick={onLocal} busy={busy === 'local'}>
          {t('Use without a server')}
        </Button>
        <Button variant="ghost" block onClick={onDemo} busy={busy === 'demo'}>
          {t('Try the demo budget')}
        </Button>
        {onCancel && (
          <Button variant="ghost" block onClick={onCancel}>
            {t('Cancel')}
          </Button>
        )}
      </div>
      <p className="s-hint">{t('Without a server, budgets stay on this device and do not sync.')}</p>
    </form>
  );
}
