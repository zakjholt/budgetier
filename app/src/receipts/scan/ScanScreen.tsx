// Scanning a paper receipt: take a photo, read the store, day and total off
// it on the phone, let the person check them, and save it. It then waits for
// its charge to post, or (opened from a transaction) links to that one.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import { q } from '@actual-app/core/shared/query';

import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { parseAmountInput } from '../../goals/goalLines';
import { useShowError } from '../../ui/errors';
import { Icon } from '../../ui/icons';
import { Banner, Button, Field, Header, Input, Loading, Screen } from '../../ui/kit';
import { PhotoViewer } from '../../ui/PhotoViewer';
import { localDay } from '../parse';

import type { Scan } from './matchScan';
import { parseScan, toRows } from './parseScan';
import { putPhoto, shrinkPhoto } from './photos';
import { linkScan, linkScans, loadScans, saveScan } from './scans';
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

type Fields = { merchant: string; date: string; total: string; tipAdded: boolean; tip: number | null };

function money(cents: number | null) {
  return cents == null ? '' : (cents / 100).toFixed(2);
}

export function ScanScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const showError = useShowError();
  const [params] = useSearchParams();
  const transactionId = params.get('tx');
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
    setFields({ merchant: read.merchant ?? '', date: read.date ?? today, total: money(read.total), tipAdded: read.tipAdded, tip: read.tip });
    setPhase('review');
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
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
    setPhase('saving');
    const id = crypto.randomUUID();
    let kept = false;
    if (photo) {
      try {
        await putPhoto(id, photo);
        kept = true;
      } catch {
        // Saved without its photo; the receipt itself matters more.
      }
    }
    const scan: Scan = {
      id,
      merchant: fields.merchant.trim() || t('Receipt'),
      date: fields.date,
      total: Math.round(amount * 100),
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
      await saveScan(scan);
      await linkScans();
      const waiting = (await loadScans()).some(s => s.id === id);
      navigate('/receipts', { replace: true, state: { scanned: waiting ? 'waiting' : 'linked' } });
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
          <label className="s-check-row">
            <input type="checkbox" checked={fields.tipAdded} onChange={e => set({ tipAdded: e.target.checked })} data-testid="scan-tip" />
            <span>
              {t('I added a tip after')}
              <span className="s-hint">{t('The charge can then be up to a third more than the total.')}</span>
            </span>
          </label>
          {error && (
            <Banner tone="danger" icon="alert">
              {error}
            </Banner>
          )}
          <Button variant="primary" block busy={phase === 'saving'} onClick={() => void save()} data-testid="save-scan">
            {transactionId ? t('Add to this transaction') : t('Save receipt')}
          </Button>
          {!transactionId && <p className="s-hint s-scan-after">{t('It’s matched to its charge when the charge posts, usually within a few days.')}</p>}
        </div>
      )}
    </Screen>
  );
}
