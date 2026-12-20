// Starts reconciling an account. The balance starts empty, so the person
// reads it off their bank statement rather than confirming the app's own
// cleared balance with one tap. A linked account can fill in the last
// balance the bank sent.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { amountToInteger, integerToAmount } from '@actual-app/core/shared/util';
import type { AccountEntity } from '@actual-app/core/types/models';

import { useFormat } from '@actual-app/web/src/hooks/useFormat';

import { parseAmountInput } from '../../goals/goalLines';
import { Button, Field, Input } from '../../ui/kit';
import { Sheet } from '../../ui/Sheet';

/** A balance typed by a person, in cents; a leading minus for money owed. Null when it isn't a number. */
export function parseBalance(input: string): number | null {
  const text = input.trim();
  const negative = /^[-−(]/.test(text) || /\)$/.test(text);
  const amount = parseAmountInput(text.replace(/^[-−(]|\)$/g, ''));
  return amount == null ? null : amountToInteger(negative ? -amount : amount);
}

export function ReconcileSheet({
  account,
  onReconcile,
  onClose,
}: {
  account: AccountEntity;
  onReconcile: (amount: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const [text, setText] = useState('');
  const amount = parseBalance(text);
  const synced = account.balance_current;

  return (
    <Sheet title={t('Reconcile {{name}}', { name: account.name })} onClose={onClose} testId="reconcile-sheet">
      <div className="s-form">
        <Field
          label={t('Balance on your bank statement')}
          hint={t('Type it from your bank, not from Budgetier, so the two can be checked against each other.')}
          error={text.trim() && amount == null ? t('Type an amount, like 1,234.56.') : undefined}
        >
          <Input
            autoFocus
            inputMode="decimal"
            placeholder="0.00"
            value={text}
            onChange={e => setText(e.target.value)}
            data-testid="reconcile-amount"
          />
        </Field>
        {synced != null && (
          <Button variant="ghost" block onClick={() => setText(String(integerToAmount(synced)))} data-testid="reconcile-use-synced">
            {t('Use the last balance from the bank: {{amount}}', { amount: format(synced, 'financial') })}
          </Button>
        )}
        <Button variant="primary" block disabled={amount == null} onClick={() => amount != null && onReconcile(amount)} data-testid="reconcile-start">
          {t('Reconcile')}
        </Button>
      </div>
    </Sheet>
  );
}
