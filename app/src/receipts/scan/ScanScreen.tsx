// Scanning a paper receipt: take a photo, read the store, day and total off
// it on the phone, let the person check them, and save it. Saving puts it in
// the budget straight away, as an uncleared transaction in the account it was
// paid with, which the bank's charge merges into later (./instant.ts). It
// links instead to a charge that's already there, or (opened from a
// transaction) to that one; with "Not sure", it waits for its charge as
// before. Opened with ?scan=<id>, it adds a receipt that was waiting.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import { q } from '@actual-app/core/shared/query';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { parseAmountInput } from '../../goals/goalLines';
import { useShowError } from '../../ui/errors';
import { Icon } from '../../ui/icons';
import { Banner, Button, Field, Header, Input, Loading, Screen, Select } from '../../ui/kit';
import { PhotoViewer } from '../../ui/PhotoViewer';
import { localDay } from '../parse';

import type { Scan } from './matchScan';
import { addReceiptTransaction, defaultsFor, isLinked, looksScanned, ruleCategory } from './instant';
import type { AccountLite } from './instant';
import { parseScan, toRows } from './parseScan';
import { getPhoto, putPhoto, shrinkPhoto } from './photos';
import { clearScan, linkScan, linkScans, loadScans, saveScan, scanMatches } from './scans';
import { loadLinks } from '../store';
import { canReadText, readText } from './textReader';

// The photo just taken, handed from the button that opened the camera to
// this screen.
let pending: Blob | null = null;

/**
 * A row (or button) that opens the camera. The photo goes to the scan
 * screen; `transactionId` links the receipt to that transaction.
 */
export function ScanPhotoInput({
  transactionId,
  className = 's-listrow',
  testId = 'scan-receipt',
  children,
}: {
  transactionId?: string;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <label className={className} data-testid={testId}>
      {children}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="s-hidden-input"
        data-testid={`${testId}-input`}
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          pending = file;
          navigate(transactionId ? `/receipts/scan?tx=${encodeURIComponent(transactionId)}` : '/receipts/scan');
        }}
      />
    </label>
  );
}

type Fields = {
  merchant: string;
  date: string;
  total: string;
  tipAdded: boolean;
  tip: number | null;
  /** The account it was paid with; '' to wait for the charge instead. */
  account: string;
  category: string;
  /** The existing payee that is this store, if any. */
  payee: string | null;
};

/** The account, payee and category a receipt from this store most likely gets. */
async function guess(merchant: string, date: string, total: number | null) {
  const d = await defaultsFor(merchant);
  let category = d.category;
  if (!category && d.account) category = await ruleCategory({ account: d.account, date, amount: -(total ?? 0), payee: d.payee });
  return { accounts: d.accounts, account: d.account ?? '', payee: d.payee, category: category ?? '' };
}

function money(cents: number | null) {
  return cents == null ? '' : (cents / 100).toFixed(2);
}

export function ScanScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const showError = useShowError();
  const [params] = useSearchParams();
  const transactionId = params.get('tx');
  const fromScan = params.get('scan');
  const { data: { grouped } = { grouped: [] } } = useCategories();
  const [accounts, setAccounts] = useState<AccountLite[]>([]);
  const [again, setAgain] = useState(false);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<'pick' | 'reading' | 'review' | 'saving'>('pick');
  const [fields, setFields] = useState<Fields | null>(null);
  const [note, setNote] = useState<'no-reader' | 'unread' | 'failed' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const started = useRef(false);

  const take = async (file: Blob) => {
    setPhase('reading');
    setError(null);
    const small = await shrinkPhoto(file);
    setPhoto(small);
    if (typeof URL.createObjectURL === 'function') setUrl(URL.createObjectURL(small));
    const today = localDay(Date.now());
    let read = parseScan([]);
    let outcome: typeof note = null;
    if (!canReadText()) outcome = 'no-reader';
    else {
      try {
        read = parseScan(toRows(await readText(small)));
        if (read.total == null) outcome = 'unread';
      } catch {
        outcome = 'failed';
      }
    }
    setNote(outcome);
    const merchant = read.merchant ?? '';
    const date = read.date ?? today;
    const g = transactionId ? { accounts: [], account: '', payee: null, category: '' } : await guess(merchant, date, read.total).catch(() => ({ accounts: [], account: '', payee: null, category: '' }));
    setAccounts(g.accounts);
    setFields({ merchant, date, total: money(read.total), tipAdded: read.tipAdded, tip: read.tip, account: g.account, category: g.category, payee: g.payee });
    setPhase('review');
  };

  // A receipt that was waiting for its charge, put in the budget now.
  const open = async (id: string) => {
    setPhase('reading');
    const scan = (await loadScans()).find(s => s.id === id);
    if (!scan) {
      navigate('/receipts', { replace: true });
      return;
    }
    const blob = scan.photo ? await getPhoto(scan.id).catch(() => null) : null;
    if (blob && typeof URL.createObjectURL === 'function') setUrl(URL.createObjectURL(blob));
    const g = await guess(scan.merchant, scan.date, scan.total).catch(() => ({ accounts: [], account: '', payee: null, category: '' }));
    setAccounts(g.accounts);
    setFields({ merchant: scan.merchant, date: scan.date, total: money(scan.total), tipAdded: scan.tipAdded, tip: scan.tip, account: g.account, category: g.category, payee: g.payee });
    setPhase('review');
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (fromScan) {
      void open(fromScan);
      return;
    }
    const file = pending;
    pending = null;
    if (file) void take(file);
  }, []);

  useEffect(() => () => void (url && URL.revokeObjectURL?.(url)), [url]);

  const save = async () => {
    if (!fields) return;
    const amount = parseAmountInput(fields.total);
    if (amount == null || amount <= 0) {
      setError(t('Enter the total from the receipt.'));
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.date)) {
      setError(t('Enter the day of the purchase.'));
      return;
    }
    const total = Math.round(amount * 100);
    const merchant = fields.merchant.trim() || t('Receipt');
    if (!transactionId && fields.account && !again) {
      // The same receipt scanned twice would count it twice.
      const { links } = await loadLinks();
      const others = [...(await loadScans()).filter(s => s.id !== fromScan), ...[...links.values()].filter(l => l.source === 'scan')];
      if (looksScanned({ merchant, date: fields.date, total }, others)) {
        setAgain(true);
        return;
      }
    }
    setPhase('saving');
    const id = fromScan ?? crypto.randomUUID();
    let kept = fromScan ? !!(await loadScans()).find(s => s.id === fromScan)?.photo : false;
    if (photo && !fromScan) {
      try {
        await putPhoto(id, photo);
        kept = true;
      } catch {
        // Saved without its photo; the receipt itself matters more.
      }
    }
    const scan: Scan = {
      id,
      merchant,
      date: fields.date,
      total,
      tip: fields.tip,
      tipAdded: fields.tipAdded,
      createdAt: Date.now(),
      photo: kept,
    };
    try {
      if (transactionId) {
        const { data } = (await aqlQuery(q('transactions').filter({ id: transactionId }).select(['id', 'amount']))) as {
          data: Array<{ id: string; amount: number }>;
        };
        await linkScan(scan, data[0] ?? { id: transactionId, amount: -scan.total }, true);
        navigate(`/transactions/${transactionId}`, { replace: true });
        return;
      }
      // Its charge may be in already: then it links to that one, or, when a
      // few could be it, waits for the person to pick rather than count twice.
      const { pairs, choices } = await scanMatches([scan]);
      if (!fields.account || (!pairs[0] && choices.has(scan.id))) {
        // Not sure which card: it waits for its charge, as before.
        await saveScan(scan);
        await linkScans();
        const waiting = (await loadScans()).some(s => s.id === id);
        navigate('/receipts', { replace: true, state: { scanned: waiting ? 'waiting' : 'linked' } });
        return;
      }
      if (pairs[0]) {
        await linkScan(scan, pairs[0].tx);
        if (fromScan) await clearScan(fromScan);
        navigate('/receipts', { replace: true, state: { scanned: 'linked' } });
        return;
      }
      const account = accounts.find(a => a.id === fields.account);
      const txId = await addReceiptTransaction(scan, {
        account: fields.account,
        category: fields.category || null,
        payee: fields.payee,
        // Nothing is coming from a bank to an account bank sync doesn't fill.
        cleared: !isLinked(account),
      });
      if (fromScan) await clearScan(fromScan);
      navigate('/receipts', { replace: true, state: { scanned: 'added', account: account?.name ?? '', transaction: txId } });
    } catch (e) {
      setPhase('review');
      showError(t('The receipt couldn’t be saved.'), e);
    }
  };

  const set = (patch: Partial<Fields>) => setFields(f => (f ? { ...f, ...patch } : f));

  return (
    <Screen testId="scan-screen" header={<Header back title={t('Scan a receipt')} />}>
      {phase === 'pick' && (
        <div className="s-card s-scan-start">
          <p>{t('Take a photo of the whole receipt, flat and in good light. The store, day and total are read on this phone.')}</p>
          <ScanPhotoInput transactionId={transactionId ?? undefined} className="s-btn s-btn-primary s-btn-block" testId="take-photo">
            <Icon name="camera" size={18} />
            <span>{t('Take a photo')}</span>
          </ScanPhotoInput>
        </div>
      )}

      {url && (
        <button type="button" className="s-scan-photo-button" onClick={() => setViewing(true)} data-testid="scan-photo-zoom">
          <img className="s-scan-photo" src={url} alt={t('Receipt photo')} data-testid="scan-photo" />
          <span className="s-scan-zoom">
            <Icon name="search" size={14} />
            {t('Tap to zoom')}
          </span>
        </button>
      )}
      {viewing && url && <PhotoViewer url={url} title={fields?.merchant || t('Receipt')} onClose={() => setViewing(false)} />}

      {phase === 'reading' && <Loading text={t('Reading the receipt…')} />}

      {fields && phase !== 'reading' && (
        <div className="s-form s-scan-form">
          {note === 'no-reader' && <Banner>{t('This device can’t read text from photos, so type in the details. The photo is kept with the receipt.')}</Banner>}
          {note === 'unread' && <Banner tone="flare" icon="alert">{t('The total couldn’t be read. Check the details against the receipt.')}</Banner>}
          {note === 'failed' && <Banner tone="flare" icon="alert">{t('The receipt couldn’t be read. Type in the details.')}</Banner>}
          {!note && <Banner icon="check">{t('Check what was read against the receipt.')}</Banner>}
          <Field label={t('Store')}>
            <Input value={fields.merchant} onChange={e => set({ merchant: e.target.value })} data-testid="scan-merchant" autoComplete="off" />
          </Field>
          <Field label={t('Day of purchase')}>
            <Input type="date" value={fields.date} onChange={e => set({ date: e.target.value })} data-testid="scan-date" />
          </Field>
          <Field label={t('Total')} hint={fields.tip != null ? t('Includes a tip of {{tip}}', { tip: money(fields.tip) }) : undefined}>
            <Input inputMode="decimal" value={fields.total} onChange={e => set({ total: e.target.value })} data-testid="scan-total" placeholder="0.00" />
          </Field>
          {!transactionId && (
            <>
              <Field label={t('Paid with')} hint={fields.account ? undefined : t('It waits for its charge, then links to it.')}>
                <Select value={fields.account} onChange={e => set({ account: e.target.value })} aria-label={t('Paid with')} data-testid="scan-account">
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                  <option value="">{t('Not sure, wait for the charge')}</option>
                </Select>
              </Field>
              {fields.account && (
                <Field label={t('Category')}>
                  <Select value={fields.category} onChange={e => set({ category: e.target.value })} aria-label={t('Category')} data-testid="scan-category">
                    <option value="">{t('Pick later')}</option>
                    {grouped
                      .filter(g => !g.is_income)
                      .map(g => (
                        <optgroup key={g.id} label={g.name}>
                          {(g.categories ?? [])
                            .filter(c => !c.hidden)
                            .map(c => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </optgroup>
                      ))}
                  </Select>
                </Field>
              )}
            </>
          )}
          <label className="s-check-row">
            <input type="checkbox" checked={fields.tipAdded} onChange={e => set({ tipAdded: e.target.checked })} data-testid="scan-tip" />
            <span>
              {t('I added a tip after')}
              <span className="s-hint">{t('The charge can then be up to 35% more than the total, plus a dollar.')}</span>
            </span>
          </label>
          {again && (
            <Banner tone="flare" icon="alert">
              <span data-testid="scan-again">{t('This looks like a receipt you already scanned: same total, same store, within two days. Save it again only if it’s a second purchase.')}</span>
            </Banner>
          )}
          {error && (
            <Banner tone="danger" icon="alert">
              {error}
            </Banner>
          )}
          <Button variant="primary" block busy={phase === 'saving'} onClick={() => void save()} data-testid="save-scan">
            {transactionId ? t('Add to this transaction') : again ? t('Save it again') : fields.account ? t('Add to budget') : t('Save receipt')}
          </Button>
          {!transactionId && (
            <p className="s-hint s-scan-after">
              {fields.account
                ? t('It counts in your budget now, as pending. When the bank’s charge comes in, the two become one.')
                : t('It’s matched to its charge when the charge posts, usually within a few days.')}
            </p>
          )}
        </div>
      )}
    </Screen>
  );
}
