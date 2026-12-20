// More › Connections › Assistant: connect OpenRouter, pick a model, and set the limits
// and privacy choices. Everything here is kept on this device.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Capacitor } from '@capacitor/core';

import { lastRequest } from '../../assistant/agent';
import { ensureModel, formatQuestionCost, loadCatalog, type CatalogModel } from '../../assistant/models';
import {
  finishSignIn,
  forgetKey,
  isConnected,
  keyInfo,
  keyPlace,
  saveKey,
  callbackUrl,
  cancelSignIn,
  returnSite,
  setReturnSite,
  startSignIn,
  subscribeConnection,
  waitingForCode,
  type KeyInfo,
  type KeyPlace,
} from '../../assistant/openrouter';
import { updateSettings, useAssistantSettings, useSpend } from '../../assistant/settings';
import { Sheet } from '../../ui/Sheet';
import { Banner, Button, Field, Header, Input, ListRow, Loading, Screen, Section, Select } from '../../ui/kit';

import { OnOff } from './SettingsScreen';

const usd = (n: number) => `$${n.toFixed(n > 0 && n < 0.01 ? 4 : 2)}`;

export function AssistantSettingsScreen() {
  const { t } = useTranslation();
  const settings = useAssistantSettings();
  const navigate = useNavigate();
  const spend = useSpend();
  const [place, setPlace] = useState<KeyPlace | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [version, setVersion] = useState(0);
  const [info, setInfo] = useState<KeyInfo | null>(null);
  const [models, setModels] = useState<CatalogModel[] | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  // A sign-in that ends with a code is still waiting after a reload or when the
  // phone app comes back from the browser.
  const [entry, setEntry] = useState<'none' | 'code' | 'key'>(() => (waitingForCode() ? 'code' : 'none'));
  // On a phone, whether the sign-in under way comes back by itself through the web app.
  const [returning, setReturning] = useState(false);
  const [siteText, setSiteText] = useState(() => returnSite() ?? '');
  const [siteError, setSiteError] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSent, setShowSent] = useState(false);
  const [limitText, setLimitText] = useState(String(settings.monthlyLimitUsd));

  useEffect(() => subscribeConnection(() => setVersion(v => v + 1)), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [p, c] = await Promise.all([keyPlace(), isConnected()]);
        if (cancelled) return;
        setPlace(p);
        setConnected(c);
        if (!c) return;
        const [i, catalog] = await Promise.all([keyInfo().catch(() => null), loadCatalog()]);
        if (cancelled) return;
        setInfo(i);
        setModels(catalog.models);
        setModelError(null);
        // Start with the recommended model, so picking one is optional.
        await ensureModel(catalog.models);
      } catch (e) {
        if (!cancelled) setModelError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [version]);

  const placeText =
    place === 'device'
      ? Capacitor.getPlatform() === 'ios'
        ? t('The key is kept in this phone’s Keychain.')
        : t('The key is kept in this phone’s secure storage (Android Keystore).')
      : place === 'server'
        ? t('The key is kept on your Budgetier server, encrypted. This browser never sees it.')
        : t('The key is kept in this browser’s storage. Anyone who can use this browser could use it.');

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const native = Capacitor.isNativePlatform();

  // Opens OpenRouter outside the app: the phone's browser in the apps, a new
  // tab on the web. On the web the tab opens before any waiting, or the
  // browser may block it.
  const openOutside = (url: Promise<string> | string) => {
    if (native) {
      void Promise.resolve(url).then(u => window.Actual.openURLInBrowser(u));
      return;
    }
    const tab = window.open('', '_blank');
    void Promise.resolve(url).then(u => {
      if (tab) tab.location.href = u;
      else location.assign(u);
    });
  };

  const signIn = (useCode = false) => {
    setError(null);
    setValue('');
    const started = startSignIn(useCode);
    const back = !useCode && callbackUrl() !== null;
    // Coming back by itself on the web: leave for OpenRouter in this tab.
    if (back && !native) {
      void run(async () => location.assign((await started).url));
      return;
    }
    // On a phone it comes back through the web app's page, which opens the
    // app; the code that page shows can still be pasted here.
    setReturning(back);
    setEntry('code');
    openOutside(started.then(s => s.url));
    started.catch(e => setError(e instanceof Error ? e.message : String(e)));
  };

  const openKeysPage = () => openOutside('https://openrouter.ai/settings/keys');

  const submitEntry = () =>
    run(async () => {
      if (entry === 'code') await finishSignIn(value);
      else await saveKey(value);
      setEntry('none');
      setValue('');
    });

  const sent = lastRequest();
  const currentModel = models?.find(m => m.id === settings.model) ?? null;

  return (
    <Screen testId="assistant-settings" header={<Header back backLabel={t('More')} title={t('Assistant')} />}>
      <Section title={t('OpenRouter')}>
        {connected === null ? (
          <Loading />
        ) : connected ? (
          <>
            <ListRow
              icon="link"
              title={t('Connected')}
              subtitle={placeText}
              right={<span className="t-volt s-label">{t('On')}</span>}
              testId="assistant-connected"
            />
            {info && (
              <ListRow
                icon="reports"
                title={t('Used on OpenRouter this month')}
                subtitle={
                  info.limitRemaining != null
                    ? t('This key has {{left}} left of its own limit', { left: usd(info.limitRemaining) })
                    : t('This key has no limit of its own on OpenRouter')
                }
                right={<span className="s-label">{usd(info.usageMonthly ?? 0)}</span>}
              />
            )}
            <ListRow icon="logout" title={t('Disconnect')} danger onClick={() => void run(forgetKey)} testId="assistant-disconnect" />
          </>
        ) : (
          <div className="s-form">
            <p className="s-hint">
              {t('The assistant uses your own OpenRouter account, so you choose the model and pay OpenRouter directly. Signing in creates a key just for Budgetier.')}
            </p>
            <p className="s-hint">{placeText}</p>
            {entry !== 'code' && (
              <Button variant="primary" block busy={busy && entry === 'none'} onClick={() => signIn()} data-testid="assistant-sign-in">
                {t('Sign in with OpenRouter')}
              </Button>
            )}
            {native && entry === 'none' && (
              <Field
                label={t('Budgetier web address')}
                hint={
                  siteError ??
                  t('Optional. Where your Budgetier web app is hosted, like budgetier.example.com. OpenRouter sends you back to the app through it, so there’s no code to copy.')
                }
              >
                <Input
                  value={siteText}
                  onChange={e => {
                    setSiteText(e.target.value);
                    setSiteError(null);
                  }}
                  onBlur={() => {
                    const saved = setReturnSite(siteText);
                    if (siteText.trim() && !saved) setSiteError(t('Type an https address, like budgetier.example.com.'));
                    else setSiteText(saved ?? '');
                  }}
                  inputMode="url"
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="budgetier.example.com"
                  data-testid="assistant-return-site"
                />
              </Field>
            )}
            {entry === 'code' && returning && (
              <ol className="s-steps" data-testid="assistant-return-steps">
                <li>{t('Sign in on the OpenRouter page that opened, and tap Authorize.')}</li>
                <li>{t('Your Budgetier web page then opens Budgetier, and it connects by itself.')}</li>
                <li>{t('If Budgetier doesn’t open, copy the code that page shows and paste it below.')}</li>
              </ol>
            )}
            {entry === 'code' && !returning && (
              <ol className="s-steps" data-testid="assistant-code-steps">
                <li>{t('Sign in on the OpenRouter page that opened. If it asks you to sign up, tap Sign in at the bottom to use your account.')}</li>
                <li>{t('Tap Authorize. OpenRouter then shows a code.')}</li>
                <li>{native ? t('Copy the code, come back to Budgetier and paste it below.') : t('Copy the code, come back to this tab and paste it below.')}</li>
              </ol>
            )}
            {entry === 'none' && callbackUrl() !== null && (
              <Button block variant="ghost" onClick={() => signIn(true)} data-testid="assistant-use-code">
                {t('Use a code instead')}
              </Button>
            )}
            {entry !== 'key' && (
              <Button
                block
                onClick={() => {
                  cancelSignIn();
                  setEntry('key');
                  setValue('');
                  setError(null);
                }}
                data-testid="assistant-paste-key"
              >
                {t('Paste an API key instead')}
              </Button>
            )}
            {entry !== 'none' && (
              <form
                className="s-form s-form-tight"
                onSubmit={e => {
                  e.preventDefault();
                  void submitEntry();
                }}
              >
                <Field
                  label={entry === 'code' ? t('Code from OpenRouter') : t('OpenRouter API key')}
                  hint={
                    entry === 'code'
                      ? t('The code works once, for 10 minutes.')
                      : t('Make one on OpenRouter under Keys, and give it a spending limit there too. It starts with sk-or-.')
                  }
                >
                  <Input
                    value={value}
                    onChange={e => setValue(e.target.value)}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    type={entry === 'key' ? 'password' : 'text'}
                    data-testid="assistant-entry"
                  />
                </Field>
                <Button variant="primary" type="submit" busy={busy} disabled={!value.trim()} data-testid="assistant-entry-save">
                  {entry === 'code' ? t('Connect') : t('Save key')}
                </Button>
                {entry === 'code' ? (
                  <Button type="button" variant="ghost" onClick={() => signIn(true)} data-testid="assistant-reopen">
                    {t('Open OpenRouter again')}
                  </Button>
                ) : (
                  <Button type="button" variant="ghost" onClick={openKeysPage} data-testid="assistant-keys-page">
                    {t('Make a key on OpenRouter')}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    cancelSignIn();
                    setEntry('none');
                    setValue('');
                    setError(null);
                  }}
                  data-testid="assistant-entry-cancel"
                >
                  {t('Cancel')}
                </Button>
              </form>
            )}
          </div>
        )}
        {error && (
          <div className="s-form">
            <Banner tone="flare" icon="alert">
              {error}
            </Banner>
          </div>
        )}
      </Section>

      {connected && (
        <Section title={t('Model')}>
          {modelError ? (
            <div className="s-form">
              <Banner tone="flare" icon="alert">
                {modelError}
              </Banner>
            </div>
          ) : (
            <ListRow
              icon="ask"
              title={currentModel ? currentModel.name : settings.model || t('Pick a model')}
              subtitle={
                currentModel
                  ? t('About {{cost}} a question', { cost: formatQuestionCost(currentModel.perQuestion) })
                  : settings.model
                    ? undefined
                    : t('See recommended models and what a question costs on each')
              }
              chevron
              onClick={() => navigate('/preferences/assistant/model')}
              testId="assistant-model"
            />
          )}
        </Section>
      )}

      <Section title={t('Limits')}>
        <div className="s-form">
          <Field
            label={t('Monthly limit on this device (US dollars)')}
            hint={t('Used this month: {{used}}. The assistant stops asking once it reaches the limit.', { used: usd(spend.usd) })}
          >
            <Input
              inputMode="decimal"
              value={limitText}
              onChange={e => setLimitText(e.target.value)}
              onBlur={() => {
                const n = Number(limitText.replace(/[^0-9.]/g, ''));
                const next = Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : settings.monthlyLimitUsd;
                updateSettings({ monthlyLimitUsd: next });
                setLimitText(String(next));
              }}
              data-testid="assistant-limit"
            />
          </Field>
          <Field label={t('Steps per question')} hint={t('Each step is one call to the model. More steps can answer harder questions and cost more.')}>
            <Select value={String(settings.maxSteps)} onChange={e => updateSettings({ maxSteps: Number(e.target.value) })}>
              {[4, 8, 12, 16].map(n => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Section>

      <Section title={t('Privacy')}>
        <ListRow
          icon="lock"
          title={t('Only providers that keep no data')}
          subtitle={t('OpenRouter sends your questions only to providers that store nothing. Some models aren’t available this way.')}
          right={<OnOff on={settings.zdr} />}
          onClick={() => updateSettings({ zdr: !settings.zdr })}
          testId="assistant-zdr"
        />
        <ListRow
          icon="note"
          title={t('Send transaction notes')}
          subtitle={t('Payees, amounts, dates and categories are always sent when the assistant looks them up')}
          right={<OnOff on={settings.sendNotes} />}
          onClick={() => updateSettings({ sendNotes: !settings.sendNotes })}
          testId="assistant-notes"
        />
        <ListRow icon="check" title={t('Ask before any change')} subtitle={t('Always on: every change waits for you on the Review screen')} right={<span className="t-dim s-label">{t('On')}</span>} />
        <ListRow icon="eye" title={t('See what was sent last time')} onClick={() => setShowSent(true)} chevron testId="assistant-last-sent" />
      </Section>

      <Section title={t('Display')}>
        <ListRow
          icon="ask"
          title={t('Show the Ask button')}
          subtitle={t('On the budget, accounts and transactions')}
          right={<OnOff on={settings.showButton} />}
          onClick={() => updateSettings({ showButton: !settings.showButton })}
          testId="assistant-show-button"
        />
      </Section>

      {showSent && (
        <Sheet title={t('Last request to OpenRouter')} onClose={() => setShowSent(false)} testId="assistant-sent-sheet">
          <div className="s-form">
            {sent ? (
              <>
                <p className="s-hint">{t('Sent {{when}}. This is everything the model saw.', { when: new Date(sent.at).toLocaleString() })}</p>
                <pre className="s-ask-pre">{JSON.stringify(sent.body, null, 2)}</pre>
              </>
            ) : (
              <p className="s-hint">{t('Nothing has been sent from this device since the app was opened.')}</p>
            )}
          </div>
        </Sheet>
      )}
    </Screen>
  );
}
