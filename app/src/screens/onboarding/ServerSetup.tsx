import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { createBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useServerURL, useSetServerURL } from '@actual-app/web/src/components/ServerContext';
import { useDispatch } from '@actual-app/web/src/redux';
import { loggedIn, signOut } from '@actual-app/web/src/users/usersSlice';

import { Icon } from '../../ui/icons';
import { Button, Field, Input } from '../../ui/kit';

import { addressesToTry } from './serverAddress';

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

export const SERVER_HELP_URL = 'https://actualbudget.org/docs/install/';

// What a sync server is, for someone who may never have heard of one.
export function ServerExplainer({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="s-explain" data-testid="server-explainer">
      <button type="button" className="s-explain-head" aria-expanded={open} onClick={onToggle}>
        <Icon name="info" size={18} />
        <span>{t('What’s an Actual server?')}</span>
        <Icon name="chevronDown" size={16} className={open ? 's-flip' : undefined} />
      </button>
      {open && (
        <div className="s-explain-body">
          <p>
            {t(
              'A small program you run yourself, at home or on a cloud host, that keeps your budget in step across your devices and desktop Actual. If you don’t have one, you can start on this phone instead.',
            )}
          </p>
          <a href={SERVER_HELP_URL} target="_blank" rel="noopener noreferrer" className="s-explain-link">
            <Icon name="link" size={14} /> {t('How to set one up')}
          </a>
        </div>
      )}
    </section>
  );
}

// Budgets on this phone only: no server, signed in as the local user.
export function useStartLocal() {
  const dispatch = useDispatch();
  const setServerUrl = useSetServerURL();
  return async () => {
    await setServerUrl(null as unknown as string);
    await dispatch(loggedIn());
  };
}

export function useStartDemo() {
  const dispatch = useDispatch();
  const startLocal = useStartLocal();
  return async () => {
    await startLocal();
    await dispatch(createBudget({ demoMode: true }));
  };
}

export function ServerSetup({
  onDone,
  onCancel,
  alternatives = false,
}: {
  onDone: () => void;
  onCancel?: () => void;
  /** Offer phone-only and the demo too (when changing server from the budget list). */
  alternatives?: boolean;
}) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const currentUrl = useServerURL();
  const setServerUrl = useSetServerURL();
  const startLocal = useStartLocal();
  const startDemo = useStartDemo();
  const [url, setUrl] = useState(currentUrl || '');
  const [busy, setBusy] = useState<null | 'connect' | 'local' | 'demo'>(null);
  const [error, setError] = useState<string | null>(null);
  const [explain, setExplain] = useState(!currentUrl);

  async function onConnect(event?: React.FormEvent) {
    event?.preventDefault();
    const tries = addressesToTry(url);
    if (tries.length === 0 || busy) return;
    setBusy('connect');
    setError(null);
    let failure: string | undefined;
    let connected: string | null = null;
    for (const address of tries) {
      const { error } = await setServerUrl(address);
      if (!error) {
        connected = address;
        break;
      }
      failure = error;
      // Only a server that couldn't be reached is worth another try over http.
      if (error !== 'network-failure') break;
    }
    setBusy(null);
    if (!connected) {
      setError(
        failure === 'network-failure'
          ? t("Budgetier couldn't reach that address. Check it, and that the server is running.")
          : t("That address doesn't look like an Actual server."),
      );
      return;
    }
    setUrl(connected);
    await dispatch(signOut());
    onDone();
  }

  async function onLocal() {
    setBusy('local');
    await startLocal();
    setBusy(null);
    onDone();
  }

  async function onDemo() {
    setBusy('demo');
    await startDemo();
    setBusy(null);
  }

  return (
    <form className="s-onboard" onSubmit={onConnect} data-testid="server-setup">
      {onCancel ? (
        <button type="button" className="s-back s-onboard-back" onClick={onCancel}>
          <Icon name="chevronLeft" size={18} /> {t('Back')}
        </button>
      ) : (
        <Brand />
      )}
      <h2>{t('Connect your Actual server')}</h2>
      <ServerExplainer open={explain} onToggle={() => setExplain(o => !o)} />
      <Field
        label={t('Server address')}
        error={error}
        hint={t('With no https:// in front, Budgetier tries https first, then http for addresses on your home network.')}
      >
        <Input
          type="url"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="actual.example.com"
          value={url}
          onChange={e => setUrl(e.target.value)}
          aria-label={t('Server address')}
        />
      </Field>
      <Button type="submit" variant="primary" block busy={busy === 'connect'} disabled={!url.trim()}>
        {t('Connect')}
      </Button>
      {alternatives && (
        <>
          <div className="s-spacer" />
          <div className="s-stack">
            <Button block onClick={onLocal} busy={busy === 'local'}>
              {t('Use without a server')}
            </Button>
            <Button variant="ghost" block onClick={onDemo} busy={busy === 'demo'}>
              {t('Try the demo budget')}
            </Button>
          </div>
          <p className="s-hint">{t('Without a server, budgets stay on this device and do not sync.')}</p>
        </>
      )}
    </form>
  );
}
