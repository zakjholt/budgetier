import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { send } from '@actual-app/core/platform/client/connection';
import * as Platform from '@actual-app/core/shared/platform';

import { createBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import {
  useAvailableLoginMethods,
  useLoginMethod,
  useRefreshLoginMethods,
  useServerURL,
} from '@actual-app/web/src/components/ServerContext';
import { useDispatch } from '@actual-app/web/src/redux';
import { loggedIn } from '@actual-app/web/src/users/usersSlice';

import { Button, Field, Input, Select } from '../../ui/kit';

import { Brand } from './ServerSetup';

function errorText(t: TFunction, error: string) {
  switch (error) {
    case 'invalid-password':
      return t('That password is not right.');
    case 'password-match':
      return t('The passwords do not match.');
    case 'network-failure':
      return t("Budgetier couldn't reach the server.");
    case 'invalid-header':
      return t('Automatic sign-in failed: no header was sent.');
    case 'proxy-not-trusted':
      return t('Automatic sign-in failed: the proxy is not trusted.');
    case 'internal-error':
      return t('The server had an internal error.');
    default:
      return t('Something went wrong: {{error}}', { error });
  }
}

async function openIdReturnUrl() {
  if (Platform.isNativeMobileApp) return 'actualbudget://localhost';
  return window.location.origin + window.location.pathname.replace(/\/[^/]*$/, '');
}

export function Login({ onChangeServer }: { onChangeServer: () => void }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const serverURL = useServerURL();
  const defaultMethod = useLoginMethod();
  const methods = useAvailableLoginMethods();
  const [method, setMethod] = useState(defaultMethod);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setMethod(defaultMethod), [defaultMethod]);

  useEffect(() => {
    if (method !== 'header') return;
    void (async () => {
      const { error } = await send('subscribe-sign-in', { password: '', loginMethod: 'header' });
      if (error) setError(error);
      else void dispatch(loggedIn());
    })();
  }, [method, dispatch]);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    if (method === 'openid') {
      const { error, redirectUrl } = await send('subscribe-sign-in', {
        returnUrl: await openIdReturnUrl(),
        loginMethod: 'openid',
      });
      setBusy(false);
      if (error) setError(error);
      else if (redirectUrl) window.location.href = redirectUrl;
      return;
    }
    const { error } = await send('subscribe-sign-in', { password, loginMethod: method });
    setBusy(false);
    if (error) {
      setError(error);
      return;
    }
    await dispatch(loggedIn());
  }

  return (
    <form className="s-onboard" onSubmit={onSubmit} data-testid="login">
      <Brand />
      <h2>{t('Sign in')}</h2>
      <p>{serverURL}</p>
      {methods.length > 1 && (
        <Field label={t('Sign in with')}>
          <Select value={method} onChange={e => setMethod(e.target.value)} aria-label={t('Sign in with')}>
            {methods.map(m => (
              <option key={m.method} value={m.method}>
                {m.displayName}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {method === 'password' && (
        <Field label={t('Password')} error={error && errorText(t, error)}>
          <Input
            type="password"
            autoFocus
            value={password}
            onChange={e => setPassword(e.target.value)}
            aria-label={t('Password')}
          />
        </Field>
      )}
      {method !== 'password' && error && <p className="s-error">{errorText(t, error)}</p>}
      {method !== 'header' && (
        <Button type="submit" variant="primary" block busy={busy} disabled={method === 'password' && !password}>
          {method === 'openid' ? t('Sign in with OpenID') : t('Sign in')}
        </Button>
      )}
      <div className="s-spacer" />
      <Button variant="ghost" block onClick={onChangeServer}>
        {t('Use a different server')}
      </Button>
    </form>
  );
}

export function Bootstrap({ onChangeServer, onDone }: { onChangeServer: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const refreshLoginMethods = useRefreshLoginMethods();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!password) return setError('invalid-password');
    if (password !== confirm) return setError('password-match');
    setBusy(true);
    const { error } = await send('subscribe-bootstrap', { password });
    if (error) {
      setBusy(false);
      setError(error);
      return;
    }
    await refreshLoginMethods();
    const signIn = await send('subscribe-sign-in', { password, loginMethod: 'password' });
    setBusy(false);
    if (signIn.error) {
      onDone();
      return;
    }
    await dispatch(loggedIn());
  }

  return (
    <form className="s-onboard" onSubmit={onSubmit} data-testid="bootstrap">
      <Brand />
      <h2>{t('Set a server password')}</h2>
      <p>{t('This server is new. Choose the password you will use to sign in to it from Budgetier and desktop Actual.')}</p>
      <Field label={t('Password')}>
        <Input type="password" value={password} onChange={e => setPassword(e.target.value)} aria-label={t('Password')} />
      </Field>
      <Field label={t('Confirm password')} error={error && errorText(t, error)}>
        <Input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} aria-label={t('Confirm password')} />
      </Field>
      <Button type="submit" variant="primary" block busy={busy}>
        {t('Set password')}
      </Button>
      <div className="s-spacer" />
      <Button variant="ghost" block onClick={() => void dispatch(createBudget({ demoMode: true }))}>
        {t('Try the demo budget')}
      </Button>
      <Button variant="ghost" block onClick={onChangeServer}>
        {t('Use a different server')}
      </Button>
    </form>
  );
}
