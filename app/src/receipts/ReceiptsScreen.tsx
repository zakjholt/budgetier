// More › Receipts: scan paper receipts, connect Gmail, see what was matched,
// and link the receipts that couldn't be matched on their own.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';

import { AskButton } from '../assistant/AskSheet';
import { Banner, Button, Empty, Header, ListRow, Money, Screen, Section } from '../ui/kit';
import { ActionSheet, Sheet } from '../ui/Sheet';

import { checkReceipts, connectGmail, disconnectGmail, onCheckProgress, transactionsAround } from './check';
import type { CheckProgress, CheckResult } from './check';
import { clearGmailLog, gmailAvailable, gmailLogEntries, helperFetch, subscribeGmailAvailable, subscribeGmailLog, usingHelper } from './gmail';
import { candidatesFor, filterOpenReceipts } from './match';
import type { MatchTx } from './match';
import { gmailLink } from './parse';
import type { Receipt } from './parse';
import { friendlyDay, itemsLabel } from './ReceiptCard';
import { PaperReceipts } from './scan/PaperReceipts';
import { loadLinks, loadState, saveLink, saveState } from './store';
import { useDeviceState } from './useOpenReceipts';
import type { ReceiptLink } from './store';

function signed(receipt: Receipt) {
  return receipt.kind === 'refund' ? receipt.total : -receipt.total;
}

export function ReceiptsScreen() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const outcome = location.state as { scanned?: 'linked' | 'waiting' | 'added'; account?: string; transaction?: string } | null;
  const scanned = outcome?.scanned;
  const state = useDeviceState();
  const [links, setLinks] = useState<Array<[string, ReceiptLink]>>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'connect' | 'check' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [picking, setPicking] = useState<{ receipt: Receipt; txs: MatchTx[] } | null>(null);
  const [menu, setMenu] = useState<Receipt | null>(null);
  const [progress, setProgress] = useState<CheckProgress | null>(null);

  useEffect(() => {
    onCheckProgress(setProgress);
    return () => onCheckProgress(null);
  }, []);

  const available = useSyncExternalStore(subscribeGmailAvailable, gmailAvailable);
  const viaServer = available && usingHelper();
  // On the web with the self-hosted helper: what the server's own checks say.
  const [server, setServer] = useState<{ everyMinutes: number; lastCheck: number | null; lastError: string | null } | null>(null);
  useEffect(() => {
    if (!viaServer) return;
    let live = true;
    void helperFetch('/status')
      .then(res => (res.ok ? res.json() : null))
      .then((body: { connected: boolean; email: string | null; everyMinutes: number; lastCheck: number | null; lastError: string | null } | null) => {
        if (!live || !body) return;
        setServer(body);
        const local = loadState();
        if (local.connected !== body.connected || (body.connected && local.email !== body.email)) {
          saveState({ ...local, connected: body.connected, email: body.email });
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [viaServer, state.connected]);

  const reload = useCallback(async () => {
    const loaded = await loadLinks();
    setLinks([...loaded.links.entries()].sort((a, b) => (a[1].date < b[1].date ? 1 : -1)));
    setDismissed(loaded.dismissed);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, state]);

  const run = async (kind: 'connect' | 'check') => {
    setBusy(kind);
    setError(null);
    try {
      setResult(kind === 'connect' ? await connectGmail() : await checkReceipts({ interactive: true }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      void reload();
    }
  };

  const open = filterOpenReceipts(
    state.receipts,
    links.map(([, l]) => l),
    dismissed,
    new Set(state.hidden),
  ).sort((a, b) => (a.date < b.date ? 1 : -1));

  const pick = async (receipt: Receipt) => {
    const txs = await transactionsAround([receipt]);
    const taken = new Set(links.map(([id]) => id));
    setPicking({ receipt, txs: candidatesFor(receipt, txs, taken) });
  };

  const describe = (r: Receipt) =>
    [friendlyDay(r.date, i18n.language), r.orderId ? t('Order {{id}}', { id: r.orderId }) : null, itemsLabel(r.label, r.count, t) ?? r.subject]
      .filter(Boolean)
      .join(' · ');

  return (
    <Screen testId="receipts-screen" header={<Header back title={t('Receipts')} right={<AskButton screen={{ kind: 'receipts' }} />} />}>
      {scanned === 'linked' && (
        <Banner icon="check">
          <span data-testid="scan-outcome">{t('Saved and matched to its charge.')}</span>
        </Banner>
      )}
      {scanned === 'added' && (
        <Banner icon="check">
          <span data-testid="scan-outcome">
            {outcome?.account
              ? t('Added to {{account}} as pending. It becomes one with the bank’s charge when that comes in.', { account: outcome.account })
              : t('Added as pending. It becomes one with the bank’s charge when that comes in.')}
          </span>
        </Banner>
      )}
      {scanned === 'waiting' && (
        <Banner icon="check">
          <span data-testid="scan-outcome">{t('Saved. It’s matched to its charge when the charge posts.')}</span>
        </Banner>
      )}
      <PaperReceipts />

      <Section title={t('Gmail')}>
        {!available && (
          <Banner>{t('Reading receipts from Gmail works in the Android app, and on the web when Budgetier runs on your own server.')}</Banner>
        )}
        {state.connected ? (
          <>
            <ListRow
              icon="mail"
              title={state.email ?? t('Connected')}
              subtitle={
                state.lastChecked
                  ? t('Last checked {{time}}', { time: new Date(state.lastChecked).toLocaleString(i18n.language) })
                  : t('Not checked yet')
              }
              testId="gmail-account"
            />
            {viaServer && server && (
              <ListRow
                icon="sync"
                title={t('Your server checks every {{minutes}} minutes', { minutes: server.everyMinutes })}
                subtitle={
                  server.lastError
                    ? t('Its last check stopped: {{message}}', { message: server.lastError })
                    : server.lastCheck
                      ? t('Last server check {{time}}', { time: new Date(server.lastCheck).toLocaleString(i18n.language) })
                      : t('Even when the app is closed')
                }
                testId="server-checks"
              />
            )}
            <ListRow icon="sync" title={busy === 'check' ? t('Checking…') : t('Check now')}
              subtitle={
                progress
                  ? progress.waiting
                    ? t('Read {{read}} of {{total}}. Gmail limits reads per minute, so waiting {{seconds}} seconds…', {
                        read: progress.read,
                        total: progress.total,
                        seconds: progress.waiting,
                      })
                    : t('Read {{read}} of {{total}} emails', progress)
                  : undefined
              } onClick={() => void run('check')} testId="check-receipts" />
            <ListRow icon="logout" title={t('Disconnect Gmail')} danger onClick={disconnectGmail} testId="disconnect-gmail" />
          </>
        ) : (
          <div className="s-card">
            <p>
              {t(
                'Connect Gmail and the app reads order confirmations and receipts from any store, read-only, and shows each one on the transaction it paid for.',
              )}
            </p>
            <Button variant="primary" icon="mail" busy={busy === 'connect'} disabled={!available} onClick={() => void run('connect')} data-testid="connect-gmail">
              {t('Connect Gmail')}
            </Button>
          </div>
        )}
        {error && <Banner tone="danger" icon="alert">{error}</Banner>}
        {!error && !busy && (state.connected || viaServer) && state.lastError && (
          <Banner tone="flare" icon="alert">
            {t('The check on {{time}} stopped: {{message}}', {
              time: new Date(state.lastError.at).toLocaleString(i18n.language),
              message: state.lastError.message,
            })}
          </Banner>
        )}
        {result && !error && (
          <Banner icon="check">
            {t('Read {{read}} new emails, found {{found}} receipts and matched {{linked}}.', result)}
          </Banner>
        )}
      </Section>

      <GmailDetails />

      {open.length > 0 && (
        <Section title={t('Not matched yet')}>
          {open.map(r => (
            <ListRow
              key={r.messageId}
              icon="receipt"
              title={r.merchant}
              subtitle={describe(r)}
              right={<Money value={signed(r)} />}
              onClick={() => setMenu(r)}
              testId="unmatched-receipt"
            />
          ))}
        </Section>
      )}

      <Section title={t('Matched')}>
        {links.length === 0 ? (
          <Empty icon="receipt" title={t('No receipts matched yet')} />
        ) : (
          links.slice(0, 50).map(([txId, l]) => (
            <ListRow
              key={txId}
              icon="receipt"
              title={l.merchant}
              subtitle={describe(l)}
              right={<Money value={signed(l)} />}
              onClick={() => navigate(`/transactions/${txId}`)}
              chevron
              testId="matched-receipt"
            />
          ))
        )}
      </Section>

      {menu && (
        <ActionSheet
          title={menu.merchant}
          testId="receipt-menu"
          onClose={() => setMenu(null)}
          actions={[
            {
              key: 'read',
              label: t('Read email'),
              icon: 'mail',
              onSelect: () =>
                gmailAvailable() ? navigate(`/email/${encodeURIComponent(menu.messageId)}`) : window.open(gmailLink(menu.messageId), '_blank', 'noopener'),
            },
            { key: 'link', label: t('Link to a transaction'), icon: 'link', onSelect: () => void pick(menu) },
            {
              key: 'hide',
              label: t('Hide this receipt'),
              icon: 'eyeOff',
              onSelect: () => {
                const current = loadState();
                saveState({ ...current, hidden: [...current.hidden, menu.messageId] });
              },
            },
          ]}
        />
      )}

      {picking && (
        <Sheet title={t('Link {{merchant}} receipt', { merchant: picking.receipt.merchant })} onClose={() => setPicking(null)} testId="link-receipt">
          {picking.txs.length === 0 ? (
            <Empty icon="search" title={t('No transactions near this date')} />
          ) : (
            picking.txs.map(tx => (
              <button
                key={tx.id}
                type="button"
                className="s-option"
                onClick={async () => {
                  await saveLink(tx.id, picking.receipt, true);
                  setPicking(null);
                  void reload();
                }}
              >
                <span>
                  {tx.payeeName || tx.importedPayee || t('No payee')} · {friendlyDay(tx.date, i18n.language)}
                </span>
                <Money value={tx.amount} />
              </button>
            ))
          )}
        </Sheet>
      )}
    </Screen>
  );
}

// What Google answered when signing in or reading Gmail failed, to copy and
// send when something in the setup is wrong. Nothing here is saved.
function GmailDetails() {
  const { t, i18n } = useTranslation();
  const entries = useSyncExternalStore(subscribeGmailLog, gmailLogEntries);
  const [copied, setCopied] = useState(false);
  if (entries.length === 0) return null;
  const text = [
    'Budgetier Gmail details',
    ...entries.map(e => `${new Date(e.at).toLocaleTimeString(i18n.language)}  ${e.text}`),
  ].join('\n');
  return (
    <Section title={t('Details for troubleshooting')}>
      <pre className="s-log" data-testid="gmail-log">{text}</pre>
      <div className="s-row" style={{ padding: '8px 16px 0' }}>
        <Button
          icon="copy"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => setCopied(true));
          }}
        >
          {copied ? t('Copied') : t('Copy details')}
        </Button>
        <Button variant="ghost" onClick={clearGmailLog}>
          {t('Clear')}
        </Button>
      </div>
    </Section>
  );
}
