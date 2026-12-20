// More › Connections › Home values: the homes whose account balance follows
// their value, and the RentCast key that estimates it. Homes can also be kept
// by hand, with a reminder every 3 months.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Capacitor } from '@capacitor/core';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import * as bindings from '@actual-app/web/src/spreadsheet/bindings';

import { checkHome, FREE_CHECKS, isStale, needsYou, type Home } from '../../homevalues/homes';
import {
  forgetKey,
  isConnected,
  keyPlace,
  RENTCAST_KEYS_PAGE,
  saveKey,
  subscribeConnection,
  type KeyPlace,
} from '../../homevalues/rentcast';
import { useHomes } from '../../homevalues/useHomes';
import { Banner, Button, Field, Header, Input, ListRow, Loading, Money, Screen, Section } from '../../ui/kit';

export const shortDate = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

export function openOutside(url: string) {
  if (Capacitor.isNativePlatform()) window.Actual.openURLInBrowser(url);
  else window.open(url, '_blank', 'noopener');
}

/** The connection's state, kept current when the key changes. */
export function useRentCast() {
  const [place, setPlace] = useState<KeyPlace | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => subscribeConnection(() => setVersion(v => v + 1)), []);
  useEffect(() => {
    let live = true;
    void Promise.all([keyPlace(), isConnected()])
      .then(([p, c]) => {
        if (!live) return;
        setPlace(p);
        setConnected(c);
      })
      .catch(() => live && setConnected(false));
    return () => {
      live = false;
    };
  }, [version]);
  return { place, connected };
}

function HomeRow({ id, name, home, onClick }: { id: string; name: string; home: Home; onClick: () => void }) {
  const { t } = useTranslation();
  const balance = (useSheetValue(bindings.accountBalance(id) as never) as number | null) ?? 0;
  const subtitle = home.pending
    ? t('A big change is waiting for your OK')
    : home.error
      ? t('The last check didn’t work')
      : isStale(home)
        ? t('Not checked since {{date}}', { date: shortDate(home.checkedAt ?? home.addedAt) })
        : needsYou(home)
        ? t('Time to update the value')
        : home.source === 'manual'
          ? home.updatedAt
            ? t('Updated by hand {{date}}', { date: shortDate(home.updatedAt) })
            : t('Updated by hand')
          : home.checkedAt
            ? t('Checked {{date}}', { date: shortDate(home.checkedAt) })
            : t('Not checked yet');
  return (
    <ListRow
      icon="home"
      title={name}
      subtitle={subtitle}
      right={needsYou(home) ? <span className="s-count">{t('Needs you')}</span> : <Money value={balance} />}
      onClick={onClick}
      chevron
      testId={`home-${id}`}
    />
  );
}

export function HomeValuesScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { homes, usage, loading } = useHomes();
  const { data: accounts = [] } = useAccounts();
  const { place, connected } = useRentCast();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const tracked = [...homes.entries()]
    .map(([id, home]) => ({ id, home, account: accounts.find(a => a.id === id) }))
    .filter(h => h.account && !h.account.closed);
  const fromRentCast = tracked.filter(h => h.home.source === 'rentcast');

  const run = async (name: string, work: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    setDone(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const checkAll = () =>
    run('check', async () => {
      let updated = 0;
      let waiting = 0;
      for (const { id } of fromRentCast) {
        const outcome = await checkHome(id);
        if (outcome.kind === 'updated') updated++;
        if (outcome.kind === 'pending') waiting++;
      }
      setDone(
        waiting > 0
          ? t('Checked. {{count}} big change waits for your OK.', { count: waiting })
          : updated > 0
            ? t('Checked. {{count}} balance updated.', { count: updated })
            : t('Checked. No balance needed to change.'),
      );
    });

  const placeText =
    place === 'device'
      ? Capacitor.getPlatform() === 'ios'
        ? t('The key is kept in this phone’s Keychain.')
        : t('The key is kept in this phone’s secure storage (Android Keystore).')
      : place === 'server'
        ? t('The key is kept on your Budgetier server, encrypted. This browser never sees it.')
        : t('The key is kept in this browser’s storage. Anyone who can use this browser could use it.');

  return (
    <Screen testId="home-values" header={<Header back backLabel={t('More')} title={t('Home values')} />}>
      <p className="s-hint s-settings-hint">
        {t('Each home is an off-budget account. When its value changes, Budgetier adds one adjustment for the difference, so the history shows every change.')}
      </p>
      <Section title={t('Homes')}>
        {loading ? (
          <Loading />
        ) : (
          tracked.map(({ id, home, account }) => (
            <HomeRow key={id} id={id} name={account!.name} home={home} onClick={() => navigate(`/home-values/${id}`)} />
          ))
        )}
        <ListRow icon="plus" title={t('Track a home')} subtitle={t('Pick an off-budget account and its address')} onClick={() => navigate('/home-values/new')} chevron testId="home-add" />
      </Section>

      <Section title={t('RentCast')}>
        {connected === null ? (
          <Loading />
        ) : connected ? (
          <>
            <ListRow icon="link" title={t('Connected')} subtitle={placeText} right={<span className="t-volt s-label">{t('On')}</span>} testId="rentcast-connected" />
            <ListRow
              icon="reports"
              title={t('Checks this month')}
              subtitle={t('RentCast’s free plan includes {{free}} a month. Checks on their own stop at 45.', { free: FREE_CHECKS })}
              right={<span className="s-label" data-testid="rentcast-usage">{t('{{used}} of {{free}}', { used: usage, free: FREE_CHECKS })}</span>}
            />
            {fromRentCast.length > 0 && (
              <ListRow icon="sync" title={busy === 'check' ? t('Checking…') : t('Check now')} subtitle={t('Asks RentCast about every home it tracks')} onClick={busy ? undefined : () => void checkAll()} testId="home-check-all" />
            )}
            <ListRow icon="logout" title={t('Disconnect')} danger onClick={() => void run('forget', forgetKey)} testId="rentcast-disconnect" />
          </>
        ) : (
          <form
            className="s-form"
            onSubmit={e => {
              e.preventDefault();
              void run('save', async () => {
                await saveKey(key);
                setKey('');
              });
            }}
          >
            <p className="s-hint">
              {t('RentCast estimates a home’s value from nearby sales. Its free plan includes 50 checks a month, and Budgetier uses about one per home each month. Only the address is sent.')}
            </p>
            <ol className="s-steps">
              <li>{t('Make a free account on RentCast and open API Dashboard.')}</li>
              <li>{t('Create an API key and copy it.')}</li>
              <li>{t('Paste it below.')}</li>
            </ol>
            <Button block onClick={() => openOutside(RENTCAST_KEYS_PAGE)} data-testid="rentcast-open">
              {t('Open RentCast')}
            </Button>
            <p className="s-hint">{placeText}</p>
            <Field label={t('RentCast API key')} hint={t('Past 50 checks in a month, RentCast charges for each one, so you can set a limit there too.')}>
              <Input
                value={key}
                onChange={e => setKey(e.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                data-testid="rentcast-key"
              />
            </Field>
            <Button type="submit" variant="primary" block busy={busy === 'save'} disabled={!key.trim()} data-testid="rentcast-save">
              {t('Save key')}
            </Button>
          </form>
        )}
      </Section>
      {error && (
        <div className="s-form">
          <Banner tone="flare" icon="alert">
            {error}
          </Banner>
        </div>
      )}
      {done && (
        <div className="s-form">
          <Banner tone="volt" icon="check">
            <span data-testid="home-check-done">{done}</span>
          </Banner>
        </div>
      )}
    </Screen>
  );
}
