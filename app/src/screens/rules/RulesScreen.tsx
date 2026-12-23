// Rules as plain sentences, sorted by what they do. Tapping one opens
// Actual's rule editor. Rules that bills make are listed too, labelled as
// from a bill; tapping one opens that bill, which is where its rule is changed.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import type { RuleEntity } from '@actual-app/core/types/models';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';

import { Empty, Header, IconButton, ListRow, Loading, Money, Screen, Section, Segmented } from '../../ui/kit';
import { useBills } from '../bills/useBills';
import { describeRule, isScheduleRule, ruleKind, type Names, type RuleKind } from './describe';

/** Whether a bill's name already ends in "bill", so it isn't said twice ("the Internet bill bill"). Exported for tests. */
export function namedBill(name: string) {
  return /\bbills?$/i.test(name.trim());
}

export function RulesScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormat();
  const [rules, setRules] = useState<RuleEntity[] | null>(null);
  const [kind, setKind] = useState<RuleKind>('category');
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const { data: { list: categories = [] } = { list: [] } } = useCategories();
  const { bills } = useBills();

  useEffect(() => {
    let live = true;
    void (send('rules-get') as Promise<RuleEntity[]>).then(list => {
      if (live) setRules(list);
    });
    return () => {
      live = false;
    };
  }, []);

  const names: Names = useMemo(
    () => ({
      payee: id => payees.find(p => p.id === id)?.name,
      account: id => accounts.find(a => a.id === id)?.name,
      category: id => categories.find(c => c.id === id)?.name,
      money: n => format(n, 'financial'),
    }),
    [accounts, categories, format, payees],
  );

  const header = (
    <Header
      back="/more"
      backLabel={t('More')}
      title={t('Rules')}
      right={<IconButton icon="plus" label={t('Add a rule')} onClick={() => navigate('/rules/new')} />}
    />
  );
  if (!rules) return <Screen header={header}><Loading /></Screen>;

  const billRules = bills
    .filter(b => b.group !== 'ended' && rules.some(r => r.id === b.schedule.rule))
    .sort((a, b) => a.name.localeCompare(b.name));
  const shown = rules
    .filter(r => !isScheduleRule(r) && ruleKind(r) === kind)
    .map(r => ({ rule: r, text: describeRule(r, names, t) }))
    .sort((a, b) => a.text.localeCompare(b.text));

  return (
    <Screen header={header} testId="rules-screen">
      <div style={{ padding: '8px 16px' }}>
        <Segmented
          label={t('Show rules that')}
          value={kind}
          onChange={setKind}
          options={[
            { value: 'category', label: t('Categories') },
            { value: 'payee', label: t('Payees') },
            { value: 'other', label: t('Other') },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <Empty icon="rules" title={kind === 'category' ? t('No category rules yet') : t('Nothing here')}>
          {kind === 'category' && <span>{t('When you pick a category for a charge, Budgetier offers to remember it for that payee.')}</span>}
        </Empty>
      ) : (
        <Section>
          {shown.map(({ rule, text }) => (
            <ListRow key={rule.id} title={text} onClick={() => navigate(`/rules/${rule.id}`)} chevron testId={`rule-${rule.id}`} />
          ))}
        </Section>
      )}
      {billRules.length > 0 && (
        <Section title={t('From bills')}>
          {billRules.map(b => (
            <ListRow
              key={b.id}
              icon="calendar"
              title={[b.payeeName ? t('From {{payee}}', { payee: b.payeeName }) : t('A charge'), b.accountName ? t('in {{account}}', { account: b.accountName }) : null]
                .filter(Boolean)
                .join(' ')}
              subtitle={
                b.categoryFromRule && b.categoryName
                  ? namedBill(b.name)
                    ? t('Links to {{name}} and goes to {{category}}', { name: b.name, category: b.categoryName })
                    : t('Links to the {{name}} bill and goes to {{category}}', { name: b.name, category: b.categoryName })
                  : namedBill(b.name)
                    ? t('Links to {{name}}', { name: b.name })
                    : t('Links to the {{name}} bill', { name: b.name })
              }
              right={<Money value={b.amount} tone="dim" />}
              onClick={() => navigate(`/bills/${b.id}`)}
              chevron
              testId={`bill-rule-${b.id}`}
            />
          ))}
        </Section>
      )}
    </Screen>
  );
}
