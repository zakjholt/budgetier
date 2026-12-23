// The payee picker for a transaction, built like the category picker: your
// recent payees first, a search where a match always comes before "add a new
// payee", and moving money to another account as one row rather than every
// account mixed into the list. Payees Actual keeps for itself (transfer
// payees, Starting Balance) don't show unless you search for them.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { q } from '@actual-app/core/shared/query';
import type { PayeeEntity } from '@actual-app/core/types/models';

import { useCreatePayeeMutation } from '@actual-app/web/src/payees';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';

import { Icon } from '../../ui/icons';
import { Label, Money, cx } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';
import { matchPayees } from './payeeMatch';

const RECENT = 8;

export function PayeePicker({
  payees,
  amount,
  selected,
  canClear,
  onSelect,
  onTransfer,
  onClose,
}: {
  payees: PayeeEntity[];
  amount: number;
  selected?: string | null;
  canClear?: boolean;
  onSelect: (id: string | null) => void;
  /** Switches the transaction to a transfer; left out where that isn't possible. */
  onTransfer?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const createPayee = useCreatePayeeMutation();

  // Who you paid lately, newest first.
  useEffect(() => {
    let cancelled = false;
    void aqlQuery(
      q('transactions')
        .filter({ payee: { $ne: null } })
        .options({ splits: 'inline' })
        .orderBy({ date: 'desc' })
        .limit(200)
        .select(['payee']),
    ).then(({ data }) => {
      if (cancelled) return;
      const seen: string[] = [];
      for (const r of data as Array<{ payee: string }>) if (!seen.includes(r.payee)) seen.push(r.payee);
      setRecent(seen);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const own = useMemo(() => payees.filter(p => !p.transfer_acct), [payees]);
  const { matches, exact, everyday } = useMemo(() => matchPayees(own, search, recent), [own, search, recent]);
  const needle = search.trim();
  const recentRows = needle ? [] : recent.map(id => everyday.find(p => p.id === id)).filter((p): p is PayeeEntity => !!p).slice(0, RECENT);
  const rest = needle ? matches : everyday.filter(p => !recentRows.includes(p));

  const choose = (id: string | null) => {
    onSelect(id);
    onClose();
  };
  const create = async () => {
    if (!needle || creating) return;
    setCreating(true);
    try {
      const id = await createPayee.mutateAsync({ name: needle });
      choose(id);
    } finally {
      setCreating(false);
    }
  };

  const row = (p: PayeeEntity, testId?: string) => (
    <button
      key={`${testId ?? 'payee'}-${p.id}`}
      type="button"
      className={cx('s-option', 's-catpick-row', p.id === selected && 's-option-selected')}
      onClick={() => choose(p.id)}
      data-testid={testId ?? `payee-${p.name}`}
    >
      <span className="s-catpick-text">
        <span className="s-catpick-name">{p.name}</span>
      </span>
      {p.id === selected && <Icon name="check" size={16} />}
    </button>
  );

  return (
    <Sheet
      title={
        <span className="s-catpick-title">
          <span>{t('Choose a payee')}</span>
          {amount !== 0 && (
            <span className="s-catpick-for">
              <Money value={amount} />
            </span>
          )}
        </span>
      }
      onClose={onClose}
      testId="payee-picker"
    >
      <label className="s-search" style={{ margin: '0 16px 8px' }}>
        <Icon name="search" size={16} />
        <input
          type="search"
          aria-label={t('Search payees')}
          placeholder={t('Search payees')}
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (matches[0]) choose(matches[0].id);
            else void create();
          }}
        />
      </label>

      {recentRows.length > 0 && (
        <div className="s-catpick-group" data-testid="payee-recent">
          <Label className="s-catpick-head">{t('Recent')}</Label>
          {recentRows.map(p => row(p))}
        </div>
      )}

      {rest.length > 0 && (
        <div className="s-catpick-group" data-testid={needle ? 'payee-matches' : 'payee-all'}>
          <Label className="s-catpick-head">{needle ? t('Matches') : t('All payees')}</Label>
          {rest.map(p => row(p))}
        </div>
      )}

      {needle && !exact && (
        <div className="s-catpick-group">
          <button type="button" className="s-option s-catpick-row" onClick={() => void create()} disabled={creating} data-testid="payee-create">
            <span className="s-catpick-text">
              <span className="s-catpick-name">{t('Add “{{name}}” as a new payee', { name: needle })}</span>
              {matches.length > 0 && <span className="s-catpick-sub">{t('Only if it isn’t one of the matches above')}</span>}
            </span>
            <Icon name="plus" size={16} />
          </button>
        </div>
      )}

      {onTransfer && !needle && (
        <div className="s-catpick-group">
          <Label className="s-catpick-head">{t('Moving money instead?')}</Label>
          <button
            type="button"
            className="s-option s-catpick-row"
            onClick={() => {
              onClose();
              onTransfer();
            }}
            data-testid="payee-transfer"
          >
            <span className="s-catpick-text">
              <span className="s-catpick-name">{t('Transfer to another account')}</span>
            </span>
            <Icon name="transfer" size={16} />
          </button>
        </div>
      )}

      {!needle && canClear && selected && (
        <div className="s-catpick-group">
          <button type="button" className="s-option s-catpick-row" onClick={() => choose(null)} data-testid="payee-none">
            <span className="s-catpick-text">
              <span className="s-catpick-name t-dim">{t('No payee')}</span>
            </span>
          </button>
        </div>
      )}
    </Sheet>
  );
}
