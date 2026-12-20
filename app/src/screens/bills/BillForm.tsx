// Adding or changing a bill in Budgetier's own form: who it's paid to, how
// much, how often, the next date, the account it's paid from and the category
// its payments go to. A new bill starts from charges that already repeat.
// Patterns the form can't make (every 2 weeks, the last Friday) keep their
// date as it is, and Actual's editor is one tap away for them.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import { q } from '@actual-app/core/shared/query';
import type { RecurConfig, RuleConditionEntity, RuleEntity } from '@actual-app/core/types/models';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { aqlQuery } from '@actual-app/web/src/queries/aqlQuery';
import { useDispatch } from '@actual-app/web/src/redux';

import { parseAmountInput } from '../../goals/goalLines';
import { useShowError } from '../../ui/errors';
import { haptic } from '../../ui/haptics';
import { Icon } from '../../ui/icons';
import { Button, Field, Header, Input, Loading, Screen, Segmented, Select, cx } from '../../ui/kit';

import { setBillGoal, useTurnGoalsOn } from './billGoal';
import { approxThreshold, dateCondition, dateValue, everyOf, withCategoryAction, type Every } from './bills';
import { useBills } from './useBills';

type Found = { id: string; payee: string; account: string; amount: number; date: RecurConfig; _conditions: RuleConditionEntity[] };

/** A bill found from charges that repeat, ready to fill the form. */
type Suggestion = { payee: string; account: string; amount: number; approx: boolean; every: Every; next: string };

/** Charges that already repeat and have no bill yet, from Actual's own finder. */
function useSuggestions(enabled: boolean, billedPayees: ReadonlySet<string>) {
  const [list, setList] = useState<Suggestion[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      const found = ((await send('schedule/discover')) ?? []) as Found[];
      const out: Suggestion[] = [];
      for (const f of found) {
        // New bills are ones you pay, so a deposit that repeats (a paycheck) isn't offered.
        if (!f.payee || billedPayees.has(f.payee) || f.amount >= 0) continue;
        const every = everyOf(f.date);
        if (every === 'other' || every === 'once') continue;
        const dates = ((await send('schedule/get-upcoming-dates', { config: f.date, count: 1 })) ?? []) as string[];
        if (!dates[0]) continue;
        const approx = f._conditions?.find(c => c.field === 'amount')?.op === 'isapprox';
        out.push({ payee: f.payee, account: f.account, amount: Math.abs(f.amount), approx, every, next: dates[0] });
        if (out.length >= 4) break;
      }
      if (!cancelled) setList(out);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
    // Look once, when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return list;
}

/** The bill's rule, read fresh, for its conditions and actions. */
async function ruleForBill(id: string): Promise<RuleEntity | null> {
  const { data } = (await aqlQuery(q('schedules').filter({ id }).select(['rule']))) as { data: Array<{ rule: string }> };
  if (!data[0]?.rule) return null;
  return ((await send('rule-get', { id: data[0].rule })) as RuleEntity | null) ?? null;
}

/** Sets which category the bill's payments go to, on the bill's rule. */
async function setBillCategory(id: string, category: string | null) {
  const rule = await ruleForBill(id);
  if (!rule) return;
  const actions = withCategoryAction(rule.actions as Array<{ op: string; field?: string }>, category) as RuleEntity['actions'];
  if (JSON.stringify(actions) === JSON.stringify(rule.actions)) return;
  const result = (await send('rule-update', { ...rule, actions })) as { error?: unknown } | null;
  if (result && 'error' in result && result.error) throw new Error(String((result.error as { message?: string }).message ?? result.error));
}

export function BillForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const showError = useShowError();
  const format = useFormat();
  const { id } = useParams<{ id: string }>();
  const { bills, isLoading } = useBills();
  const editing = id ? bills.find(b => b.id === id) : undefined;
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const { data: { list: categories, grouped } = { list: [], grouped: [] } } = useCategories();

  const turnGoalsOn = useTurnGoalsOn();
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [amountText, setAmountText] = useState('');
  const [approx, setApprox] = useState<'exact' | 'about'>('exact');
  const [every, setEvery] = useState<Every | 'other'>('monthly');
  const [date, setDate] = useState(monthUtils.currentDay());
  const [accountPick, setAccount] = useState<string | null>(null);
  const [category, setCategory] = useState('');
  const [setAside, setSetAside] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fill the form once from the bill being changed.
  useEffect(() => {
    if (loaded || !id || !editing) return;
    const s = editing.schedule;
    setName(s.name ?? '');
    setPayeeName(editing.payeeName ?? '');
    setAmountText(format(editing.amount, 'financial').replace(/[^\d.,]/g, ''));
    setApprox(s._amountOp === 'isapprox' ? 'about' : 'exact');
    setEvery(editing.every);
    setDate(s.next_date ?? monthUtils.currentDay());
    setAccount(s._account ?? '');
    setCategory(editing.categoryFromRule ? (editing.category ?? '') : '');
    setLoaded(true);
  }, [loaded, id, editing, format]);

  const billedPayees = useMemo(() => new Set(bills.filter(b => b.group !== 'ended').map(b => b.schedule._payee).filter((p): p is string => !!p)), [bills]);
  const suggestions = useSuggestions(!id && !isLoading, billedPayees);

  const payeeOptions = useMemo(() => payees.filter(p => !p.transfer_acct).map(p => p.name).sort((a, b) => a.localeCompare(b)), [payees]);
  const openAccounts = accounts.filter(a => !a.closed);
  // A new bill starts on the first budget account, since a bill with no account never links.
  const account = accountPick ?? (id ? '' : (openAccounts.find(a => !a.offbudget)?.id ?? ''));
  const newPayee = !!payeeName.trim() && !payees.some(p => p.name.toLowerCase() === payeeName.trim().toLowerCase());
  const amount = parseAmountInput(amountText);
  const cents = amount == null ? null : Math.round(amount * 100);
  const spread = every === 'quarterly' || every === 'yearly' || every === 'once';
  // On by default for bills that come less often than monthly.
  const aside = setAside ?? spread;

  const use = (s: Suggestion) => {
    setPayeeName(payees.find(p => p.id === s.payee)?.name ?? '');
    setAmountText((s.amount / 100).toFixed(2));
    setApprox(s.approx ? 'about' : 'exact');
    setEvery(s.every);
    setDate(s.next);
    setAccount(s.account ?? '');
  };

  const save = async () => {
    setError(null);
    if (!payeeName.trim() && !name.trim()) return setError(t('Say who it’s paid to.'));
    if (cents == null || cents <= 0) return setError(t('Enter the amount, like 120.00.'));
    if (!date) return setError(t('Pick the next date.'));
    setBusy(true);
    try {
      let payee: string | null = null;
      if (payeeName.trim()) {
        payee = payees.find(p => p.name.toLowerCase() === payeeName.trim().toLowerCase())?.id ?? null;
        if (!payee) payee = (await send('payee-create', { name: payeeName.trim() })) as string;
      }
      const income = editing ? !editing.outgoing : false;
      const value = income ? cents : -cents;
      const conditions: RuleConditionEntity[] = [];
      if (payee) conditions.push({ op: 'is', field: 'payee', value: payee } as RuleConditionEntity);
      if (account) conditions.push({ op: 'is', field: 'account', value: account } as RuleConditionEntity);
      const keepAmount = editing && cents === editing.amount && (approx === 'about') === (editing.schedule._amountOp === 'isapprox');
      conditions.push(
        (keepAmount
          ? editing!.schedule._conditions.find(c => c.field === 'amount')
          : { op: approx === 'about' ? 'isapprox' : 'is', field: 'amount', value }) as RuleConditionEntity,
      );
      const oldDate = editing ? dateCondition(editing.schedule._conditions) : undefined;
      const keepDate = !!editing && oldDate && date === editing.schedule.next_date && every === editing.every;
      conditions.push(
        (keepDate
          ? oldDate
          : every === 'other'
            ? { ...oldDate, value: { ...(oldDate?.value as RecurConfig), start: date } }
            : { op: every === 'once' ? 'is' : 'isapprox', field: 'date', value: dateValue(every, date) }) as RuleConditionEntity,
      );

      let billId: string;
      if (editing) {
        billId = editing.id;
        await send('schedule/update', { schedule: { id: billId, name: name.trim() || null }, conditions, resetNextDate: !keepDate });
        // Actual's update merges conditions, so take the account off the rule by hand when it's gone.
        if (!account && editing.schedule._account) {
          const rule = await ruleForBill(billId);
          if (rule) await send('rule-update', { ...rule, conditions: rule.conditions.filter(c => c.field !== 'account') });
        }
      } else {
        billId = (await send('schedule/create', { schedule: { name: name.trim() || null, posts_transaction: false }, conditions } as never)) as string;
      }
      await setBillCategory(billId, category || null);

      const cat = categories.find(c => c.id === category);
      if (!editing && aside && cat && spread) {
        await setBillGoal(cat, { id: billId, name: name.trim() || null }, payeeName.trim(), true, categories);
        turnGoalsOn();
      }

      haptic('confirm');
      dispatch(addNotification({ notification: { type: 'message', message: editing ? t('Saved the bill.') : t('Added the bill.') } }));
      navigate(editing ? `/bills/${billId}` : '/bills', { replace: true });
    } catch (e) {
      showError(editing ? t('Couldn’t save the bill.') : t('Couldn’t add the bill.'), e);
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <Header
      back={() => navigate(-1)}
      backLabel={t('Cancel')}
      title={id ? t('Change bill') : t('New bill')}
    />
  );
  if (id && (isLoading || !loaded)) return <Screen header={header}><Loading /></Screen>;

  const slack = cents ? approxThreshold(cents) : 0;
  const matchHint =
    cents && (payeeName || account)
      ? t('Charges{{from}}{{in}}, {{amount}}, within 2 days of each date, will link to this bill.', {
          from: payeeName ? ` ${t('from {{payee}}', { payee: payeeName })}` : '',
          in: account ? ` ${t('in {{account}}', { account: accounts.find(a => a.id === account)?.name ?? '' })}` : '',
          amount: approx === 'about' ? t('within {{slack}} of {{amount}}', { slack: format(slack, 'financial'), amount: format(cents, 'financial') }) : format(cents, 'financial'),
        })
      : null;

  return (
    <Screen header={header} testId="bill-form">
      {suggestions.length > 0 && (
        <div className="s-bill-found">
          <span className="s-label t-volt">
            <Icon name="repeat" size={13} /> {t('These charges repeat')}
          </span>
          <div className="s-chips" style={{ padding: 0 }}>
            {suggestions.map(s => (
              <button key={s.payee} type="button" className="s-bill-suggestion" onClick={() => use(s)} data-testid={`suggest-${s.payee}`}>
                <span>{payees.find(p => p.id === s.payee)?.name}</span>
                <span className="s-hint">
                  {s.approx ? t('about {{amount}}', { amount: format(s.amount, 'financial') }) : format(s.amount, 'financial')}
                  {', '}
                  {s.every === 'weekly' ? t('weekly') : s.every === 'monthly' ? t('monthly') : s.every === 'quarterly' ? t('every 3 months') : t('yearly')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
      <form
        className="s-bill-form"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label={t('Who it’s paid to')} hint={newPayee ? t('A new payee called {{name}}.', { name: payeeName.trim() }) : undefined}>
          <Input value={payeeName} onChange={e => setPayeeName(e.target.value)} list="bill-payees" autoComplete="off" data-testid="bill-payee" />
          <datalist id="bill-payees">
            {payeeOptions.map(n => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </Field>
        <div className="s-bill-form-row">
          <Field label={t('Amount')}>
            <Input value={amountText} onChange={e => setAmountText(e.target.value)} inputMode="decimal" placeholder="0.00" data-testid="bill-amount" />
          </Field>
          <Segmented
            label={t('Amount')}
            value={approx}
            onChange={setApprox}
            options={[
              { value: 'exact', label: t('Exactly') },
              { value: 'about', label: t('About') },
            ]}
          />
        </div>
        <div className="s-field">
          <span className="s-label">{t('How often')}</span>
          <Segmented
            label={t('How often')}
            value={every}
            onChange={setEvery}
            options={[
              { value: 'weekly' as const, label: t('Weekly') },
              { value: 'monthly' as const, label: t('Monthly') },
              { value: 'quarterly' as const, label: t('3 months') },
              { value: 'yearly' as const, label: t('Yearly') },
              { value: 'once' as const, label: t('Once') },
              ...(every === 'other' || editing?.every === 'other' ? [{ value: 'other' as const, label: t('As it is') }] : []),
            ]}
          />
        </div>
        <div className="s-bill-form-row">
          <Field label={t('Next one')}>
            <Input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="bill-date" />
          </Field>
          <Field label={t('Pays from')}>
            <Select value={account} onChange={e => setAccount(e.target.value)} aria-label={t('Pays from')} data-testid="bill-account">
              <option value="">{t('No account yet')}</option>
              {openAccounts.map(a => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('Category')} hint={category ? undefined : t('With a category, Bills shows whether the money is ready.')}>
          <Select value={category} onChange={e => setCategory(e.target.value)} aria-label={t('Category')} data-testid="bill-category">
            <option value="">{t('None')}</option>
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
        <Field label={t('Name (optional)')} hint={t('Shown instead of the payee, like “Car insurance”.')}>
          <Input value={name} onChange={e => setName(e.target.value)} data-testid="bill-name" />
        </Field>
        {!editing && category && spread && (
          <button type="button" className="s-bill-switch" role="switch" aria-checked={aside} onClick={() => setSetAside(!aside)} data-testid="bill-form-set-aside">
            <span className="s-bill-switch-text">
              <span>{t('Set aside each month')}</span>
              <span className="t-dim">{t('Adds a goal so the money is in {{category}} by each date.', { category: categories.find(c => c.id === category)?.name ?? '' })}</span>
            </span>
            <span className={cx('s-switch', aside && 's-switch-on')} aria-hidden="true">
              <span />
            </span>
          </button>
        )}
        {matchHint && <p className="s-hint" style={{ margin: 0 }}>{matchHint}</p>}
        {error && (
          <p className="s-error" role="alert" style={{ margin: 0 }}>
            {error}
          </p>
        )}
        <Button variant="primary" block type="submit" busy={busy} data-testid="bill-save">
          {editing ? t('Save bill') : t('Add bill')}
        </Button>
        {editing && (
          <button type="button" className="s-link" style={{ alignSelf: 'center', minHeight: 44 }} onClick={() => navigate(`/schedules/${editing.id}`)}>
            {t('More options in Actual’s editor')}
          </button>
        )}
      </form>
    </Screen>
  );
}
