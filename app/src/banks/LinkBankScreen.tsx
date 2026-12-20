// Banks › Link a bank. One screen from "which service" to linked:
// 1. The service: skipped when your server has only one set up.
// 2. The bank accounts it can see (SimpleFIN and the other listed services),
//    or a sign-in at the bank first (GoCardless, in Actual's bank picker).
// 3. Each bank account matched to a budget account, picked by name or balance,
//    with where to start bringing charges in. Then link, and back to Banks.
// `?account=` starts from one budget account (the register's "Link" door), so
// its bank account is matched to it.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import { currentDay } from '@actual-app/core/shared/months';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { openPage, onReturnFromPage } from '../platform/bankBrowser';
import { Banner, Button, Empty, Header, ListRow, Loading, Money, Screen, Section, Segmented, Select } from '../ui/kit';
import { useShowError } from '../ui/errors';

import {
  bankBalance,
  institutionName,
  monthStart,
  proposeMatches,
  SERVICE_NAMES,
  SIMPLEFIN_BRIDGE,
  type BankAccount,
  type BankService,
  type Match,
  type MatchTarget,
} from './banks';
import { LISTED, listBankAccounts, useBankServices, useEnableBankingSignIn, useGoCardlessSignIn, useLinkBankAccounts } from './services';

type Step =
  | { kind: 'service' }
  | { kind: 'loading'; service: BankService }
  | { kind: 'signin'; service: BankService }
  | { kind: 'match'; service: BankService; matches: Match[]; requisitionId?: string }
  | { kind: 'error'; service: BankService; message: string; needsSetup?: boolean };

function targetValue(target: MatchTarget) {
  return target.kind === 'existing' ? target.id : target.kind === 'new' ? (target.offBudget ? 'new-off' : 'new-on') : 'skip';
}
function targetFrom(value: string): MatchTarget {
  if (value === 'new-on') return { kind: 'new', offBudget: false };
  if (value === 'new-off') return { kind: 'new', offBudget: true };
  if (value === 'skip') return { kind: 'skip' };
  return { kind: 'existing', id: value };
}

export function LinkBankScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const showError = useShowError();
  const [params] = useSearchParams();
  const chosenId = params.get('account') ?? undefined;
  const askedService = params.get('service') as BankService | null;
  const { data: accounts = [] } = useAccounts();
  const { providers, ready, serverStatus, permissionWarning } = useBankServices();
  const goCardlessSignIn = useGoCardlessSignIn();
  const enableBankingSignIn = useEnableBankingSignIn();
  const link = useLinkBankAccounts();
  const [step, setStep] = useState<Step>({ kind: 'service' });
  const [start, setStart] = useState<'month' | 'ninety'>('month');
  const [busy, setBusy] = useState(false);
  const [waitingForBridge, setWaitingForBridge] = useState(false);
  const chosen = chosenId ? accounts.find(a => a.id === chosenId) : undefined;

  const local = useMemo(() => accounts.map(a => ({ ...a, balance: a.balance_current })), [accounts]);

  const load = useCallback(
    async (service: BankService) => {
      if (!LISTED.includes(service)) {
        setStep({ kind: 'signin', service });
        return;
      }
      setStep({ kind: 'loading', service });
      const result = await listBankAccounts(service);
      if ('error' in result) setStep({ kind: 'error', service, message: result.error, needsSetup: result.needsSetup });
      else setStep({ kind: 'match', service, matches: proposeMatches(local, result.accounts, service, chosenId) });
    },
    [chosenId, local],
  );

  // With one service set up (or one asked for), there's nothing to choose.
  const only = askedService && ready.some(p => p.id === askedService) ? askedService : ready.length === 1 ? ready[0].id : null;
  useEffect(() => {
    if (step.kind === 'service' && only && serverStatus === 'online') void load(only as BankService);
  }, [load, only, serverStatus, step.kind]);

  // Back from SimpleFIN Bridge: read the accounts again, keeping choices already made.
  useEffect(() => {
    if (!waitingForBridge) return undefined;
    return onReturnFromPage(() => {
      setWaitingForBridge(false);
      void load('simpleFin');
    });
  }, [load, waitingForBridge]);

  const back = chosen ? `/accounts/${chosen.id}` : '/banks';
  const header = <Header back={back} backLabel={chosen ? chosen.name : t('Banks')} title={t('Link a bank')} />;

  if (serverStatus === 'no-server') {
    return (
      <Screen header={header} testId="link-bank">
        <Empty icon="bank" title={t('Bank sync needs your Actual server')}>
          <span>{t('This budget is kept on this phone only. Your Actual server is what fetches charges from your bank.')}</span>
        </Empty>
      </Screen>
    );
  }
  if (serverStatus === 'offline') {
    return (
      <Screen header={header} testId="link-bank">
        <Empty icon="cloud" title={t('Your server can’t be reached')}>
          <span>{t('Linking a bank goes through your Actual server. Try again once it’s back.')}</span>
        </Empty>
      </Screen>
    );
  }

  if (step.kind === 'service') {
    if (ready.length === 0) {
      const canSetUp = providers.filter(p => p.canConfigure);
      return (
        <Screen header={header} testId="link-bank">
          <div className="s-form">
            <p>{t('Your Actual server reaches banks through a bank service, and none is set up yet. It’s set up once, for everyone who uses the server.')}</p>
            {canSetUp.length === 0 && (
              <Banner tone="wire" icon="info">
                {permissionWarning === 'file-owner'
                  ? t('Only your server’s admin can set up a service for everyone. As this budget’s owner, you can set up SimpleFIN or Pluggy.ai for this budget alone, from desktop Actual.')
                  : t('Ask your server’s admin to set one up: SimpleFIN for the US and Canada, GoCardless or Enable Banking for Europe.')}
              </Banner>
            )}
          </div>
          {canSetUp.length > 0 && (
            <Section title={t('Set up a service')}>
              {canSetUp.map(p => (
                <ListRow key={p.id} icon="server" title={p.displayName} subtitle={p.description} onClick={() => void p.onConfigure()} chevron testId={`bank-setup-${p.id}`} />
              ))}
            </Section>
          )}
        </Screen>
      );
    }
    return (
      <Screen header={header} testId="link-bank">
        <Section title={t('Which service reaches your bank?')}>
          {ready.map(p => (
            <ListRow key={p.id} icon="bank" title={p.displayName} subtitle={p.description} onClick={() => void load(p.id as BankService)} chevron testId={`bank-service-${p.id}`} />
          ))}
        </Section>
      </Screen>
    );
  }

  if (step.kind === 'loading') {
    return (
      <Screen header={header} testId="link-bank">
        <Loading text={t('Asking {{service}} for your accounts…', { service: SERVICE_NAMES[step.service] })} />
      </Screen>
    );
  }

  if (step.kind === 'error') {
    const provider = providers.find(p => p.id === step.service);
    return (
      <Screen header={header} testId="link-bank">
        <div className="s-form">
          <Banner tone="flare" icon="alert">{t('{{service}} couldn’t list your accounts: {{message}}', { service: SERVICE_NAMES[step.service], message: step.message })}</Banner>
          {step.needsSetup && provider?.canConfigure ? (
            <Button variant="primary" block onClick={() => void provider.onConfigure()}>{t('Set up {{service}} again', { service: SERVICE_NAMES[step.service] })}</Button>
          ) : (
            <Button variant="primary" block onClick={() => void load(step.service)}>{t('Try again')}</Button>
          )}
        </div>
      </Screen>
    );
  }

  if (step.kind === 'signin') {
    const service = step.service;
    return (
      <Screen header={header} testId="link-bank">
        <div className="s-form">
          <p>
            {t('{{service}} opens your bank’s own sign-in. Budgetier never sees your bank password; your bank tells your server which accounts you agreed to share.', {
              service: SERVICE_NAMES[service],
            })}
          </p>
          <Button
            variant="primary"
            block
            icon="bank"
            onClick={() => {
              if (service === 'enableBanking') {
                void enableBankingSignIn(chosenId);
                return;
              }
              goCardlessSignIn(token => {
                setStep({
                  kind: 'match',
                  service,
                  requisitionId: token.id,
                  matches: proposeMatches(local, token.accounts as BankAccount[], service, chosenId),
                });
              });
            }}
            data-testid="bank-choose"
          >
            {t('Choose your bank')}
          </Button>
        </div>
      </Screen>
    );
  }

  // step.kind === 'match'
  const { service, matches } = step;
  const already = matches.filter(m => m.why === 'linked');
  const rows = matches.filter(m => m.why !== 'linked');
  const toLink = rows.filter(m => m.target.kind !== 'skip');
  const usedIds = new Set(matches.flatMap(m => (m.target.kind === 'existing' ? [m.target.id] : [])));
  const free = accounts.filter(a => !a.closed && !a.account_id);
  const setTarget = (id: string, target: MatchTarget) =>
    setStep({ ...step, matches: matches.map(m => (m.bank.account_id === id ? { ...m, target, why: 'none' } : m)) });

  const submit = async () => {
    setBusy(true);
    try {
      await link(
        toLink.map(m => ({
          service,
          bank: m.bank,
          requisitionId: step.requisitionId,
          upgradingId: m.target.kind === 'existing' ? m.target.id : undefined,
          offBudget: m.target.kind === 'new' && m.target.offBudget,
          startingDate: start === 'month' ? monthStart(currentDay()) : undefined,
        })),
      );
      dispatch(
        addNotification({
          notification: {
            type: 'message',
            message:
              toLink.length === 1
                ? t('Linked 1 account. Its charges are coming in.')
                : t('Linked {{count}} accounts. Their charges are coming in.', { count: toLink.length }),
          },
        }),
      );
      navigate(chosen ? `/accounts/${chosen.id}` : '/banks', { replace: true });
    } catch (error) {
      showError(t('Couldn’t link the accounts.'), error);
    } finally {
      setBusy(false);
    }
  };

  const whyText = (m: Match) => {
    const target = m.target.kind === 'existing' ? accounts.find(a => a.id === (m.target as { id: string }).id) : undefined;
    if (m.target.kind === 'skip') return t('Won’t be linked');
    if (m.target.kind === 'new') return m.target.offBudget ? t('A new account, off budget') : t('A new account, on budget, so its charges come out of your categories');
    if (m.why === 'chosen') return t('The account you started from');
    if (m.why === 'name') return t('Same name as {{name}}', { name: target?.name });
    if (m.why === 'balance') return t('Same balance as {{name}}', { name: target?.name });
    return t('Linked to {{name}}', { name: target?.name });
  };

  return (
    <Screen
      header={header}
      testId="link-bank"
      footer={
        <div className="s-form" style={{ borderTop: '1px solid var(--rule)' }}>
          <Button variant="primary" block busy={busy} disabled={toLink.length === 0} onClick={() => void submit()} data-testid="bank-link-submit">
            {toLink.length === 1 ? t('Link 1 account') : t('Link {{count}} accounts', { count: toLink.length })}
          </Button>
        </div>
      }
    >
      {rows.length === 0 ? (
        <div className="s-form">
          <p>{t('Every account {{service}} can see is already linked.', { service: SERVICE_NAMES[service] })}</p>
        </div>
      ) : (
        <p className="s-hint" style={{ padding: '14px 16px 0' }}>
          {t('Budgetier matched these by name and balance. Change any that look wrong.')}
        </p>
      )}
      {rows.map(m => {
        const value = targetValue(m.target);
        return (
          <section key={m.bank.account_id} className="s-bank-match" data-testid={`bank-match-${m.bank.name}`}>
            <div className="s-bank-match-head">
              <span>
                <span>{m.bank.name}</span>
                <span className="s-hint">{[institutionName(m.bank), m.bank.mask ? `··${m.bank.mask}` : null].filter(Boolean).join(' · ')}</span>
              </span>
              <Money value={bankBalance(m.bank.balance, service)} />
            </div>
            <Select
              aria-label={t('Budget account for {{name}}', { name: m.bank.name })}
              value={value}
              onChange={e => setTarget(m.bank.account_id, targetFrom(e.target.value))}
              data-testid={`bank-target-${m.bank.name}`}
            >
              <option value="new-on">{t('New account, on budget')}</option>
              <option value="new-off">{t('New account, off budget')}</option>
              {free
                .filter(a => a.id === value || !usedIds.has(a.id))
                .map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              <option value="skip">{t('Don’t link this one')}</option>
            </Select>
            <span className={m.target.kind === 'existing' && m.why !== 'none' ? 's-bank-match-why t-volt' : 's-bank-match-why'}>{whyText(m)}</span>
          </section>
        );
      })}

      {rows.length > 0 && (
        <div className="s-form">
          <Segmented
            label={t('Bring in charges from')}
            value={start}
            onChange={setStart}
            options={[
              { value: 'month', label: t('This month') },
              { value: 'ninety', label: t('Last 90 days') },
            ]}
          />
          <p className="s-hint">{t('Charges you already entered by hand are matched, not added twice.')}</p>
        </div>
      )}

      {already.length > 0 && (
        <p className="s-hint" style={{ padding: '0 16px' }}>
          {already.length === 1 ? t('1 more is already linked.') : t('{{count}} more are already linked.', { count: already.length })}
        </p>
      )}

      {service === 'simpleFin' && (
        <Section title={t('Somewhere else')}>
          <ListRow
            icon="bank"
            title={t('Add another bank')}
            subtitle={waitingForBridge ? t('Come back here when you’re done, and the new accounts show up.') : t('Opens SimpleFIN Bridge, where you sign in to your bank')}
            onClick={() => {
              setWaitingForBridge(true);
              void openPage(SIMPLEFIN_BRIDGE);
            }}
            testId="bank-add-simplefin"
          />
        </Section>
      )}
    </Screen>
  );
}
