// Rules as plain sentences, sorted by what they do. Tapping one opens
// Actual's rule editor.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import type { RuleEntity } from '@actual-app/core/types/models';

import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { usePayees } from '@actual-app/web/src/hooks/usePayees';

import { Empty, Header, IconButton, ListRow, Loading, Screen, Section, Segmented } from '../../ui/kit';
import { describeRule, isScheduleRule, ruleKind, type Names, type RuleKind } from './describe';

export function RulesScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormat();
  const [rules, setRules] = useState<RuleEntity[] | null>(null);
  const [kind, setKind] = useState<RuleKind>('category');
  const { data: payees = [] } = usePayees();
  const { data: accounts = [] } = useAccounts();
  const { data: { list: categories = [] } = { list: [] } } = useCategories();

  useEffect(() => {
    let live = true;
    void (send('rules-get') as Promise<RuleEntity[]>).then(list => {
      if (live) setRules(list.filter(r => !isScheduleRule(r)));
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

  const shown = rules
    .filter(r => ruleKind(r) === kind)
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
    </Screen>
  );
}
