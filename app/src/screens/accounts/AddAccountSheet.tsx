// Budgetier's one sheet for adding an account, used everywhere an account
// can be added (Accounts, the Add tab when there are none, Get started).
// It replaces Actual's two desktop dialogs: a kind, a name and today's
// balance, in your budget unless you say otherwise. Bank linking plugs in
// through onLinkBank; without it the link isn't shown.
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';

import { currencyToAmount } from '@actual-app/core/shared/util';

import { useCreateAccountMutation } from '@actual-app/web/src/accounts/mutations';
import { useAccountGroups } from '@actual-app/web/src/hooks/useAccountGroups';
import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';

import { isActualServer } from '../../storage/router';
import { Icon } from '../../ui/icons';
import { Button, Chip, Field, Input, Select } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

export type AccountKind = 'checking' | 'savings' | 'credit' | 'cash';

export type AddedAccount = { id: string; name: string; balance: number };

/** Today's balance as an amount (not cents), signed for the kind: a credit
 *  card's balance is what you owe, so it counts against you. Exported for tests. */
export function signedBalance(text: string, kind: AccountKind): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  const parsed = currencyToAmount(trimmed);
  if (parsed == null || Number.isNaN(parsed)) return null;
  return kind === 'credit' ? -Math.abs(parsed) : parsed;
}

export function AddAccountSheet({
  onClose,
  onAdded,
  onLinkBank,
  testId = 'add-account-sheet',
}: {
  onClose: () => void;
  /** Called with the new account once it exists. The sheet closes itself first. */
  onAdded: (account: AddedAccount) => void;
  /** Link a bank instead of adding an account by hand. */
  onLinkBank?: () => void;
  testId?: string;
}) {
  const { t } = useTranslation();
  const { data: accounts = [] } = useAccounts();
  const { data: groups = [] } = useAccountGroups();
  const createAccount = useCreateAccountMutation();

  const kinds: Array<{ kind: AccountKind; label: string }> = [
    { kind: 'checking', label: t('Checking') },
    { kind: 'savings', label: t('Savings') },
    { kind: 'credit', label: t('Credit card') },
    { kind: 'cash', label: t('Cash') },
  ];
  const nameFor = (k: AccountKind) => kinds.find(x => x.kind === k)?.label ?? '';

  const [kind, setKind] = useState<AccountKind>('checking');
  const [name, setName] = useState(nameFor('checking'));
  const [nameTouched, setNameTouched] = useState(false);
  const [balance, setBalance] = useState('');
  const [more, setMore] = useState(false);
  const [offBudget, setOffBudget] = useState(false);
  // An off-budget account can be a home; then Home values offers to follow its value.
  const [trackHome, setTrackHome] = useState(false);
  const navigate = useNavigate();
  const [group, setGroup] = useState('');
  const [error, setError] = useState<{ field: 'name' | 'balance'; text: string } | null>(null);

  function pickKind(k: AccountKind) {
    setKind(k);
    if (!nameTouched) setName(nameFor(k));
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError({ field: 'name', text: t('Give the account a name.') });
    if (accounts.some(a => !a.closed && a.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      return setError({ field: 'name', text: t('You already have an account called {{name}}.', { name: trimmed }) });
    }
    const amount = signedBalance(balance, kind);
    if (amount == null) return setError({ field: 'balance', text: t('That isn’t an amount. Type it like 2,500.00.') });
    setError(null);
    createAccount.mutate(
      { name: trimmed, balance: amount, offBudget, accountGroupId: group || null },
      {
        onSuccess: id => {
          onClose();
          onAdded({ id: id as string, name: trimmed, balance: amount });
          // Tracking opens on top, so Back from it lands where Add would have.
          if (offBudget && trackHome) void navigate(`/home-values/new?account=${id as string}`);
        },
      },
    );
  }

  return (
    <Sheet title={t('Add an account')} onClose={onClose} testId={testId}>
      <form className="s-addacct" onSubmit={onSubmit}>
        <div className="s-addacct-kinds" role="group" aria-label={t('Kind of account')}>
          {kinds.map(k => (
            <Chip key={k.kind} active={kind === k.kind} onClick={() => pickKind(k.kind)}>
              {k.label}
            </Chip>
          ))}
        </div>
        <Field label={t('Name')} error={error?.field === 'name' ? error.text : undefined}>
          <Input
            value={name}
            onChange={e => {
              setName(e.target.value);
              setNameTouched(true);
            }}
            aria-label={t('Name')}
            data-testid="add-account-name"
          />
        </Field>
        <Field
          label={kind === 'credit' ? t('What you owe today') : t('Balance today')}
          hint={
            offBudget
              ? t('What it’s worth right now. It shows in your net worth, not your budget.')
              : kind === 'credit'
                ? t('What the card company shows right now. It counts against what you have to budget.')
                : t('What your bank shows right now. It becomes money to budget.')
          }
          error={error?.field === 'balance' ? error.text : undefined}
        >
          <Input
            inputMode="decimal"
            placeholder="0.00"
            value={balance}
            onChange={e => setBalance(e.target.value)}
            aria-label={kind === 'credit' ? t('What you owe today') : t('Balance today')}
            className="s-input-money"
            data-testid="add-account-balance"
          />
        </Field>
        <button type="button" className="s-addacct-more" aria-expanded={more} onClick={() => setMore(m => !m)}>
          <span>
            <span>{t('More options')}</span>
            <span className="s-hint">
              {offBudget ? t('Off budget') : t('In your budget')}
              {group ? ` · ${groups.find(g => g.id === group)?.name ?? ''}` : ''}
            </span>
          </span>
          <Icon name="chevronDown" size={16} className={more ? 's-flip' : undefined} />
        </button>
        {more && (
          <div className="s-stack">
            <div className="s-check-row">
              <input
                id="add-account-offbudget"
                type="checkbox"
                checked={offBudget}
                onChange={e => setOffBudget(e.target.checked)}
                aria-describedby="add-account-offbudget-hint"
                data-testid="add-account-offbudget"
              />
              <span>
                <label htmlFor="add-account-offbudget">{t('Keep it off budget')}</label>
                <span className="s-hint" id="add-account-offbudget-hint">
                  {t('For investments, loans or a house: counted in your net worth but not in your budget. This can’t be changed later.')}
                </span>
              </span>
            </div>
            {offBudget && kind !== 'credit' && (
              <div className="s-check-row">
                <input
                  id="add-account-home"
                  type="checkbox"
                  checked={trackHome}
                  onChange={e => setTrackHome(e.target.checked)}
                  aria-describedby="add-account-home-hint"
                  data-testid="add-account-home"
                />
                <span>
                  <label htmlFor="add-account-home">{t('It’s a home: track its value')}</label>
                  <span className="s-hint" id="add-account-home-hint">
                    {t('Next, Home values asks for the address, or you type the value. The balance then follows it.')}
                  </span>
                </span>
              </div>
            )}
            {groups.length > 0 && (
              <Field label={t('Group')}>
                <Select value={group} onChange={e => setGroup(e.target.value)} aria-label={t('Group')}>
                  <option value="">{t('No group')}</option>
                  {groups.map(g => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
        <Button type="submit" variant="primary" block busy={createAccount.isPending} data-testid="add-account-submit">
          {t('Add account')}
        </Button>
        {onLinkBank && (
          <Button
            variant="ghost"
            block
            icon="link"
            onClick={() => {
              onClose();
              onLinkBank();
            }}
            data-testid="add-account-link-bank"
          >
            {t('Link a bank instead')}
          </Button>
        )}
      </form>
    </Sheet>
  );
}

/** The add-account sheet with the app's usual wiring: a new account opens
 *  its register unless onAdded says otherwise, and with a server, Link a bank
 *  opens Banks › Link a bank. */
export function useAddAccountSheet(onAdded?: (account: AddedAccount) => void): { open: () => void; sheet: ReactNode } {
  const [shown, setShown] = useState(false);
  const navigate = useNavigate();
  const serverURL = useServerURL();
  const sheet = shown ? (
    <AddAccountSheet
      onClose={() => setShown(false)}
      onAdded={onAdded ?? (account => void navigate(`/accounts/${account.id}`))}
      onLinkBank={isActualServer(serverURL) ? () => void navigate('/banks/link') : undefined}
    />
  ) : null;
  return { open: () => setShown(true), sheet };
}
