// The next-step card's Get started mode for a new budget (startSteps.ts
// decides which step shows). Each button does its step right here and
// brings you back to the budget.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { q } from '@actual-app/core/shared/query';
import { amountToInteger } from '@actual-app/core/shared/util';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useQuery } from '@actual-app/web/src/hooks/useQuery';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { Icon } from '../../ui/icons';
import { Button, Label, cx } from '../../ui/kit';
import { useAddAccountSheet } from '../accounts/AddAccountSheet';

import { readPhase, startStep, stepNumber, writePhase, type StartPhase, type StartStep } from './startSteps';

export function useGetStarted({
  budgetType,
  toBudget,
  budgeted,
}: {
  budgetType: 'envelope' | 'tracking';
  toBudget: number;
  budgeted: number;
}) {
  const [budgetId] = useMetadataPref('id');
  const [phase, setPhaseState] = useState<StartPhase>(() => readPhase(budgetId));
  useEffect(() => setPhaseState(readPhase(budgetId)), [budgetId]);
  const setPhase = (p: StartPhase) => {
    writePhase(budgetId, p);
    setPhaseState(p);
  };

  const { data: accounts = [], isPending: accountsPending } = useAccounts();
  const onBudgetAccounts = accounts.filter(a => !a.offbudget && !a.closed).length;
  const spendsQuery = useQuery<{ id: string }>(
    () => q('transactions').filter({ starting_balance_flag: false, 'account.offbudget': false }).select(['id']).limit(1),
    [],
  );

  const loading = accountsPending || spendsQuery.isLoading;
  const step = loading
    ? null
    : startStep({ phase, budgetType, onBudgetAccounts, toBudget, budgeted, spends: spendsQuery.data?.length ?? 0 });

  // The guide starts the first time a budget shows with no account, and
  // then keeps going through the other two steps.
  useEffect(() => {
    if (step === 'account' && phase === 'none') {
      writePhase(budgetId, 'active');
      setPhaseState('active');
    }
  }, [step, phase, budgetId]);

  return { step, loading, setPhase, budgetDone: budgeted !== 0 };
}

function Steps({ step, budgetDone }: { step: StartStep; budgetDone: boolean }) {
  const { t } = useTranslation();
  const items: Array<{ key: StartStep; label: string; done: boolean }> = [
    { key: 'account', label: t('Add your first account'), done: step !== 'account' },
    { key: 'job', label: t('Give your money a job'), done: budgetDone },
    { key: 'spend', label: t('Log your first spend'), done: step === 'finished' },
  ];
  return (
    <ol className="s-start-steps" aria-label={t('Getting started')}>
      {items.map(item => (
        <li key={item.key} className={cx(item.done && 's-start-done', item.key === step && 's-start-now')}>
          <span className="s-start-mark" aria-hidden="true">
            {item.done && <Icon name="check" size={12} />}
          </span>
          <span>
            {item.label}
            {item.done ? <span className="s-sr-only">{t(', done')}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function GetStartedCard({
  step,
  month,
  toBudget,
  budgetDone,
  setPhase,
  onTools,
}: {
  step: StartStep;
  month: string;
  toBudget: number;
  budgetDone: boolean;
  setPhase: (p: StartPhase) => void;
  onTools: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const format = useFormat();
  const money = (cents: number) => format(cents, 'financial');
  const addAccount = useAddAccountSheet(account =>
    dispatch(
      addNotification({
        notification: {
          type: 'message',
          message: t('Added {{name}} with {{amount}}.', { name: account.name, amount: format(amountToInteger(account.balance), 'financial') }),
        },
      }),
    ),
  );

  let kicker: string;
  let text: string;
  let actions: React.ReactNode;
  if (step === 'account') {
    kicker = t('Get started · 1 of 3');
    text = t('Add the account you spend from, with what’s in it today. That’s the money you’ll budget.');
    actions = (
      <Button variant="primary" block onClick={addAccount.open} data-testid="start-add-account">
        {t('Add your first account')}
      </Button>
    );
  } else if (step === 'job') {
    kicker = t('Get started · 2 of 3');
    text = t('{{amount}} has no job yet. Put it in the categories you’ll spend from this month.', { amount: money(toBudget) });
    actions = (
      <>
        <Button variant="primary" block onClick={() => navigate('/budget/assign', { state: { month } })} data-testid="start-give-job">
          {t('Give it a job')}
        </Button>
        <Button variant="ghost" block onClick={() => setPhase('skip-job')} data-testid="start-skip-job">
          {t('Log a spend first')}
        </Button>
      </>
    );
  } else if (step === 'spend') {
    kicker = t('Get started · 3 of 3');
    text = t('Next time you buy something, add it here. It comes out of its category, so you always see what’s left.');
    actions = (
      <>
        <Button variant="primary" block onClick={() => navigate('/transactions/new')} data-testid="start-add-spend">
          {t('Add a spend')}
        </Button>
        <Button variant="ghost" block onClick={() => setPhase('done')} data-testid="start-later">
          {t('I’ll do this later')}
        </Button>
      </>
    );
  } else {
    kicker = t('You’re set up');
    text = t('Your money is in Budgetier and your first spend is in. From here this card shows what your month needs next.');
    actions = (
      <Button block onClick={() => setPhase('done')} data-testid="start-finish">
        {t('Got it')}
      </Button>
    );
  }

  return (
    <section className="s-next s-next-volt" data-testid="next-step" data-step={`start-${step}`} data-start={stepNumber(step)} aria-label={kicker}>
      <div className="s-next-head">
        <Label>{kicker}</Label>
        <button type="button" className="s-next-tools" onClick={onTools} data-testid="month-tools">
          {t('Month tools')}
        </button>
      </div>
      <p className="s-next-text">{text}</p>
      <Steps step={step} budgetDone={budgetDone} />
      <div className="s-next-actions">{actions}</div>
      {addAccount.sheet}
    </section>
  );
}
