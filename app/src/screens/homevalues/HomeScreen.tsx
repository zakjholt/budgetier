// One home: set it up (which account, its address, your share, where the value
// comes from), see the latest estimate, answer a big change, check now, set
// the value by hand, or stop tracking.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import type { AccountEntity } from '@actual-app/core/types/models';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useSheetValue } from '@actual-app/web/src/hooks/useSheetValue';
import * as bindings from '@actual-app/web/src/spreadsheet/bindings';

import {
  acceptPending,
  checkHome,
  keepBalance,
  previewEstimate,
  removeHome,
  setByHand,
  shareOf,
  startTracking,
  saveHome,
  type Every,
  isStale,
  type Home,
  type Source,
} from '../../homevalues/homes';
import type { Estimate } from '../../homevalues/rentcast';
import { useHomes } from '../../homevalues/useHomes';
import { Banner, Button, Field, Header, Input, ListRow, Loading, Money, Screen, Section, Segmented, Select } from '../../ui/kit';

import { AddressInput } from './AddressInput';
import { shortDate, useRentCast } from './HomeValuesScreen';

const NEW = '__new__';

/** Off-budget accounts that no bank keeps up to date. */
export function canTrack(a: AccountEntity) {
  return a.offbudget === 1 && !a.closed && !a.account_sync_source && !a.bank;
}

const wholeDollars = (text: string) => {
  const n = Number(text.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

export function HomeScreen() {
  const { accountId } = useParams<{ accountId: string }>();
  const { homes, loading } = useHomes();
  if (loading) return <Loading />;
  const home = accountId ? homes.get(accountId) : undefined;
  return home && accountId ? <TrackedHome id={accountId} home={home} /> : <SetupHome homes={homes} />;
}

function useRun() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (name: string, work: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, setError, run };
}

function Settings({
  address,
  setAddress,
  share,
  setShare,
  source,
  setSource,
  every,
  setEvery,
}: {
  address: string;
  setAddress: (v: string) => void;
  share: string;
  setShare: (v: string) => void;
  source: Source;
  setSource: (v: Source) => void;
  every: Every;
  setEvery: (v: Every) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Segmented<Source>
        label={t('Where the value comes from')}
        value={source}
        onChange={setSource}
        options={[
          { value: 'rentcast', label: t('RentCast') },
          { value: 'manual', label: t('By hand') },
        ]}
      />
      <AddressInput
        value={address}
        onChange={setAddress}
        hint={
          source === 'rentcast'
            ? t('Pick a suggestion from OpenStreetMap, or type street, city, state and ZIP. Only the address is sent to RentCast.')
            : t('For your own reference.')
        }
      />
      <Field label={t('Your share, in percent')} hint={t('Less than 100 if you own part of it.')}>
        <Input value={share} onChange={e => setShare(e.target.value)} inputMode="decimal" data-testid="home-share" />
      </Field>
      {source === 'rentcast' && (
        <Field label={t('Check')}>
          <Select value={every} onChange={e => setEvery(e.target.value as Every)} data-testid="home-every">
            <option value="month">{t('Every month')}</option>
            <option value="quarter">{t('Every 3 months')}</option>
            <option value="never">{t('Only when I tap Check now')}</option>
          </Select>
        </Field>
      )}
    </>
  );
}

function parseShare(text: string) {
  const n = Number(text.replace('%', '').trim());
  if (!Number.isFinite(n) || n <= 0 || n > 100) throw new Error('Enter your share as a percent, from 1 to 100.');
  return Math.round(n * 100) / 100;
}

function SetupHome({ homes }: { homes: Map<string, Home> }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: accounts = [] } = useAccounts();
  const { connected } = useRentCast();
  const choices = accounts.filter(a => canTrack(a) && !homes.has(a.id));
  // Opened from Add account for a new home: that account is the one to track.
  const [params] = useSearchParams();
  const [account, setAccount] = useState(params.get('account') ?? '');
  const [newName, setNewName] = useState('');
  const [address, setAddress] = useState('');
  const [share, setShare] = useState('100');
  const [source, setSource] = useState<Source>('rentcast');
  const [every, setEvery] = useState<Every>('month');
  const [value, setValue] = useState('');
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const { busy, error, setError, run } = useRun();

  useEffect(() => {
    if (!account && accounts.length > 0) setAccount(choices[0]?.id ?? NEW);
  }, [account, accounts.length, choices]);
  useEffect(() => setEstimate(null), [address, source]);

  const selected = accounts.find(a => a.id === account);
  const balance = (useSheetValue(bindings.accountBalance(selected?.id ?? '') as never) as number | null) ?? 0;

  const accountId = async () => {
    if (account !== NEW) return account;
    const name = newName.trim();
    if (!name) throw new Error('Name the new account.');
    return (await send('account-create', { name, offBudget: true })) as string;
  };

  const track = (withEstimate: boolean) =>
    run('track', async () => {
      if (!address.trim() && source === 'rentcast') throw new Error('Enter the home’s address.');
      const pct = parseShare(share);
      const handValue = source === 'manual' && value.trim() ? wholeDollars(value) : null;
      if (source === 'manual' && value.trim() && !handValue) throw new Error('Enter the home’s value in dollars.');
      const id = await accountId();
      await startTracking(id, { address: address.trim(), share: pct, source, every }, withEstimate ? estimate : null);
      if (handValue) await setByHand(id, handValue);
      navigate(`/home-values/${id}`, { replace: true });
    });

  let preview: number | null = null;
  try {
    preview = estimate ? shareOf({ share: parseShare(share) }, estimate.price) : null;
  } catch {
    preview = null;
  }

  return (
    <Screen testId="home-setup" header={<Header back backLabel={t('Home values')} title={t('Track a home')} />}>
      <div className="s-form">
        <Field label={t('Account')} hint={t('Off-budget accounts that aren’t linked to a bank.')}>
          <Select value={account} onChange={e => setAccount(e.target.value)} data-testid="home-account">
            {choices.map(a => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value={NEW}>{t('New account')}</option>
          </Select>
        </Field>
        {account === NEW && (
          <Field label={t('New account name')}>
            <Input value={newName} onChange={e => setNewName(e.target.value)} placeholder={t('Home')} data-testid="home-new-name" />
          </Field>
        )}
        <Settings {...{ address, setAddress, share, setShare, source, setSource, every, setEvery }} />

        {source === 'rentcast' && connected === false && (
          <Banner tone="wire">{t('Add your RentCast API key on Home values first, or choose By hand.')}</Banner>
        )}

        {source === 'rentcast' && !estimate && (
          <Button
            variant="primary"
            block
            busy={busy === 'estimate'}
            disabled={!address.trim() || connected === false}
            onClick={() =>
              void run('estimate', async () => {
                setEstimate(await previewEstimate(address));
              })
            }
            data-testid="home-estimate"
          >
            {t('Get estimate')}
          </Button>
        )}

        {estimate && (
          <div className="s-form s-form-tight" data-testid="home-preview">
            <ListRow
              icon="home"
              title={<Money value={estimate.price * 100} />}
              subtitle={t('RentCast’s estimate, from {{low}} to {{high}}', {
                low: `$${estimate.low.toLocaleString('en-US')}`,
                high: `$${estimate.high.toLocaleString('en-US')}`,
              })}
            />
            {estimate.address && <p className="s-hint">{t('RentCast found {{address}}.', { address: estimate.address })}</p>}
            {preview !== null && account !== NEW && (
              <p className="s-hint" data-testid="home-preview-change">
                {t('The balance goes from {{from}} to {{to}}, with one adjustment for the difference.', {
                  from: `$${(balance / 100).toLocaleString('en-US')}`,
                  to: `$${(preview / 100).toLocaleString('en-US')}`,
                })}
              </p>
            )}
            <Button variant="primary" block busy={busy === 'track'} onClick={() => void track(true)} data-testid="home-track">
              {t('Track and update the balance')}
            </Button>
            <Button block onClick={() => void track(false)} data-testid="home-track-keep">
              {t('Track, and keep the balance for now')}
            </Button>
          </div>
        )}

        {source === 'manual' && (
          <>
            <Field label={t('Value now, in dollars')} hint={t('Leave it empty to keep the balance as it is. Budgetier reminds you every 3 months.')}>
              <Input value={value} onChange={e => setValue(e.target.value)} inputMode="decimal" data-testid="home-value" />
            </Field>
            <Button variant="primary" block busy={busy === 'track'} onClick={() => void track(false)} data-testid="home-track">
              {t('Track')}
            </Button>
          </>
        )}

        {error && (
          <Banner tone="flare" icon="alert">
            <span onClick={() => setError(null)}>{error}</span>
          </Banner>
        )}
      </div>
    </Screen>
  );
}

function TrackedHome({ id, home }: { id: string; home: Home }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: accounts = [] } = useAccounts();
  const account = accounts.find(a => a.id === id);
  const balance = (useSheetValue(bindings.accountBalance(id) as never) as number | null) ?? 0;
  const { busy, error, run } = useRun();
  const [message, setMessage] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState(home.address);
  const [share, setShare] = useState(String(home.share));
  const [source, setSource] = useState<Source>(home.source);
  const [every, setEvery] = useState<Every>(home.every);

  const act = (name: string, work: () => Promise<string | null>) =>
    run(name, async () => {
      setMessage(null);
      setMessage(await work());
    });

  return (
    <Screen testId="home-detail" header={<Header back backLabel={t('Home values')} title={account?.name ?? t('Home')} />}>
      <Section title={t('Balance')}>
        <ListRow
          icon="home"
          title={<Money value={balance} testId="home-balance" />}
          subtitle={home.address || (home.source === 'manual' ? t('Kept by hand') : '')}
          onClick={() => navigate(`/accounts/${id}`)}
          chevron
        />
        {home.estimate && (
          <ListRow
            icon="reports"
            title={t('RentCast: {{price}}', { price: `$${home.estimate.price.toLocaleString('en-US')}` })}
            subtitle={t('From {{low}} to {{high}}, {{date}}', {
              low: `$${home.estimate.low.toLocaleString('en-US')}`,
              high: `$${home.estimate.high.toLocaleString('en-US')}`,
              date: shortDate(home.estimate.at),
            })}
          />
        )}
      </Section>

      <div className="s-form">
        {home.pending && (
          <div className="s-form s-form-tight" data-testid="home-pending">
            <Banner tone="wire">
              {t('RentCast now says {{price}}. That would move the balance by more than 10%, to {{to}}.', {
                price: `$${home.pending.price.toLocaleString('en-US')}`,
                to: `$${(home.pending.balance / 100).toLocaleString('en-US')}`,
              })}
            </Banner>
            <Button variant="primary" block busy={busy === 'accept'} onClick={() => void act('accept', async () => {
                await acceptPending(id);
                return t('Balance updated.');
              })} data-testid="home-accept">
              {t('Use the new value')}
            </Button>
            <Button block onClick={() => void act('keep', async () => {
                await keepBalance(id);
                return t('Kept the balance as it is.');
              })} data-testid="home-keep">
              {t('Keep the balance')}
            </Button>
          </div>
        )}
        {home.error && !home.pending && (
          <Banner tone="flare" icon="alert">
            {t('The last check, {{date}}, didn’t work: {{message}}', { date: shortDate(home.error.at), message: home.error.message })}
          </Banner>
        )}
        {!home.error && isStale(home) && (
          <Banner tone="flare" icon="alert">
            {t('RentCast hasn’t checked this home since {{date}}. Checks run only on a device with your RentCast key, so add the key here, check now, or update the value by hand.', {
              date: shortDate(home.checkedAt ?? home.addedAt),
            })}
          </Banner>
        )}

        {home.source === 'rentcast' && (
          <Button
            block
            busy={busy === 'check'}
            onClick={() =>
              void act('check', async () => {
                const outcome = await checkHome(id);
                return outcome.kind === 'updated'
                  ? t('Balance updated.')
                  : outcome.kind === 'pending'
                    ? null
                    : t('No change needed.');
              })
            }
            data-testid="home-check"
          >
            {t('Check now')}
          </Button>
        )}

        <form
          className="s-form s-form-tight"
          onSubmit={e => {
            e.preventDefault();
            void act('hand', async () => {
              const price = wholeDollars(value);
              if (!price) throw new Error(t('Enter the home’s value in dollars.'));
              await setByHand(id, price);
              setValue('');
              return t('Balance updated.');
            });
          }}
        >
          <Field label={t('Update by hand: the home’s value, in dollars')} hint={home.share === 100 ? undefined : t('Your {{share}}% share is worked out for you.', { share: home.share })}>
            <Input value={value} onChange={e => setValue(e.target.value)} inputMode="decimal" data-testid="home-hand-value" />
          </Field>
          <Button type="submit" block busy={busy === 'hand'} disabled={!value.trim()} data-testid="home-hand-save">
            {t('Update value')}
          </Button>
        </form>

        {message && (
          <Banner tone="volt" icon="check">
            <span data-testid="home-message">{message}</span>
          </Banner>
        )}
        {error && (
          <Banner tone="flare" icon="alert">
            {error}
          </Banner>
        )}
      </div>

      <Section title={t('Settings')}>
        {editing ? (
          <div className="s-form">
            <Settings {...{ address, setAddress, share, setShare, source, setSource, every, setEvery }} />
            <Button
              variant="primary"
              block
              busy={busy === 'save'}
              onClick={() =>
                void act('save', async () => {
                  await saveHome(id, { ...home, address: address.trim(), share: parseShare(share), source, every, error: null });
                  setEditing(false);
                  return t('Saved. The balance changes at the next check or update.');
                })
              }
              data-testid="home-save"
            >
              {t('Save')}
            </Button>
          </div>
        ) : (
          <ListRow
            icon="edit"
            title={t('Address, share and checks')}
            subtitle={
              home.source === 'manual'
                ? t('By hand, your share {{share}}%', { share: home.share })
                : home.every === 'never'
                  ? t('RentCast when you tap Check now, your share {{share}}%', { share: home.share })
                  : t('RentCast {{every}}, your share {{share}}%', { every: home.every === 'month' ? t('every month') : t('every 3 months'), share: home.share })
            }
            onClick={() => setEditing(true)}
            chevron
            testId="home-edit"
          />
        )}
        <ListRow
          icon="trash"
          title={t('Stop tracking')}
          subtitle={t('The account and its history stay as they are.')}
          danger
          onClick={() =>
            void run('stop', async () => {
              await removeHome(id);
              navigate('/home-values', { replace: true });
            })
          }
          testId="home-stop"
        />
      </Section>
    </Screen>
  );
}
