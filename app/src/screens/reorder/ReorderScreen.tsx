// Reorder categories, category groups and accounts by dragging, as on desktop
// Actual. On a phone, press and hold a row (or its grip) and drag it; screen
// readers and keyboards use the grip button. Moves go through Actual's own
// mutations, so the new order syncs to every device.
import { useMemo } from 'react';
import {
  Button as AriaButton,
  DropIndicator,
  GridList,
  GridListItem,
  isTextDropItem,
  useDragAndDrop,
  type ItemDropTarget,
} from 'react-aria-components';
import { useTranslation } from 'react-i18next';

import type { AccountEntity, CategoryEntity, CategoryGroupEntity } from '@actual-app/core/types/models';
import { useMoveAccountMutation } from '@actual-app/web/src/accounts/mutations';
import { useMoveCategoryGroupMutation, useReorderCategoryMutation } from '@actual-app/web/src/budget/mutations';
import { computeAccountMove } from '@actual-app/web/src/components/sidebar/accountTreeMoves';
import { useAccountGroups } from '@actual-app/web/src/hooks/useAccountGroups';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';

import { Icon } from '../../ui/icons';
import { Empty, Header, Label, Loading, Screen, Section } from '../../ui/kit';

const GROUP_TYPE = 'application/x-signal-category-group';
const EXPENSE_TYPE = 'application/x-signal-expense-category';
const INCOME_TYPE = 'application/x-signal-income-category';
const ONBUDGET_TYPE = 'application/x-signal-onbudget-account';
const OFFBUDGET_TYPE = 'application/x-signal-offbudget-account';

// Actual's move handlers put the moved item *before* targetId (null = end).
function beforeId<T extends { id: string }>(list: T[], target: ItemDropTarget) {
  const key = String(target.key);
  if (target.dropPosition === 'before') return key;
  const idx = list.findIndex(item => item.id === key);
  return idx >= 0 && idx + 1 < list.length ? list[idx + 1].id : null;
}

function Row({ id, name, testId }: { id: string; name: string; testId: string }) {
  const { t } = useTranslation();
  return (
    <GridListItem id={id} textValue={name} className="s-reorder-row" data-testid={testId}>
      <AriaButton slot="drag" className="s-reorder-grip" aria-label={t('Drag {{name}}', { name })}>
        <Icon name="grip" size={18} />
      </AriaButton>
      <span className="s-reorder-name">{name}</span>
    </GridListItem>
  );
}

function useListDnd({
  type,
  getId,
  onMove,
}: {
  type: string;
  getId: (key: string) => string | undefined;
  onMove: (id: string, target: ItemDropTarget) => void;
}) {
  return useDragAndDrop({
    getItems: keys => [...keys].map(key => ({ [type]: String(key), 'text/plain': String(key) })),
    acceptedDragTypes: [type],
    // Rows can't be dropped onto each other, only between them.
    getDropOperation: target => (target.type === 'item' && target.dropPosition === 'on' ? 'cancel' : 'move'),
    renderDropIndicator: target => <DropIndicator target={target} className="s-reorder-drop" />,
    onReorder: e => {
      const [key] = e.keys;
      if (e.target.dropPosition !== 'on' && getId(String(key))) onMove(String(key), e.target);
    },
    onInsert: async e => {
      if (e.target.dropPosition === 'on') return;
      const [item] = e.items;
      if (!item || !isTextDropItem(item)) return;
      const id = await item.getText(type);
      onMove(id, e.target);
    },
    onRootDrop: async e => {
      const [item] = e.items;
      if (!item || !isTextDropItem(item)) return;
      const id = await item.getText(type);
      onMove(id, { type: 'item', key: '__end__', dropPosition: 'after' });
    },
  });
}

function CategoryList({ group, income }: { group: CategoryGroupEntity; income: boolean }) {
  const { t } = useTranslation();
  const reorderCategory = useReorderCategoryMutation();
  const categories = group.categories ?? [];
  const { dragAndDropHooks } = useListDnd({
    type: income ? INCOME_TYPE : EXPENSE_TYPE,
    getId: key => categories.find(c => c.id === key)?.id,
    onMove: (id, target) =>
      reorderCategory.mutate({
        id,
        groupId: group.id,
        targetId: String(target.key) === '__end__' ? null : beforeId(categories, target),
      }),
  });
  return (
    <div className="s-reorder-group" data-testid={`reorder-group-${group.name}`}>
      <div className="s-reorder-group-head">
        <Label>{group.name}</Label>
      </div>
      <GridList
        aria-label={t('{{name}} categories', { name: group.name })}
        items={categories}
        dragAndDropHooks={dragAndDropHooks}
        renderEmptyState={() => <div className="s-reorder-empty">{t('Drop a category here')}</div>}
        className="s-reorder-list"
      >
        {(category: CategoryEntity) => <Row id={category.id} name={category.name} testId={`reorder-category-${category.name}`} />}
      </GridList>
    </div>
  );
}

function CategoryGroupList({ groups }: { groups: CategoryGroupEntity[] }) {
  const { t } = useTranslation();
  const moveGroup = useMoveCategoryGroupMutation();
  const { dragAndDropHooks } = useListDnd({
    type: GROUP_TYPE,
    getId: key => groups.find(g => g.id === key)?.id,
    onMove: (id, target) => moveGroup.mutate({ id, targetId: beforeId(groups, target) }),
  });
  return (
    <GridList aria-label={t('Category groups')} items={groups} dragAndDropHooks={dragAndDropHooks} className="s-reorder-list">
      {(group: CategoryGroupEntity) => <Row id={group.id} name={group.name} testId={`reorder-groupitem-${group.name}`} />}
    </GridList>
  );
}

export function ReorderCategoriesScreen() {
  const { t } = useTranslation();
  const { data, isPending } = useCategories();
  const grouped = data?.grouped ?? [];
  const expense = grouped.filter(g => !g.is_income);
  const income = grouped.filter(g => g.is_income);
  const header = <Header back backLabel={t('More')} title={t('Reorder categories')} />;
  if (isPending) return <Screen header={header}><Loading /></Screen>;
  return (
    <Screen header={header} testId="reorder-categories">
      <p className="s-hint" style={{ padding: '12px 16px 0' }}>
        {t('Press and hold a row, then drag it. Drag a category into another group to move it there.')}
      </p>
      <Section title={t('Groups')}>
        <CategoryGroupList groups={expense} />
      </Section>
      <Section title={t('Categories')}>
        {expense.map(group => (
          <CategoryList key={group.id} group={group} income={false} />
        ))}
        {income.map(group => (
          <CategoryList key={group.id} group={group} income />
        ))}
      </Section>
    </Screen>
  );
}

function AccountList({ label, accounts, all, type }: { label: string; accounts: AccountEntity[]; all: AccountEntity[]; type: string }) {
  const moveAccount = useMoveAccountMutation();
  const { data: groups = [] } = useAccountGroups();
  const liveGroupIds = useMemo(() => new Set(groups.map(g => g.id)), [groups]);
  const { dragAndDropHooks } = useListDnd({
    type,
    getId: key => accounts.find(a => a.id === key)?.id,
    onMove: (id, target) => {
      const last = String(target.key) === '__end__' ? accounts[accounts.length - 1] : null;
      const move = computeAccountMove({
        accounts: all,
        liveGroupIds,
        draggedId: id,
        target: {
          kind: 'account',
          accountId: last ? last.id : String(target.key),
          position: last ? 'after' : (target.dropPosition as 'before' | 'after'),
        },
      });
      if (move != null) moveAccount.mutate(move);
    },
  });
  return (
    <GridList aria-label={label} items={accounts} dragAndDropHooks={dragAndDropHooks} className="s-reorder-list">
      {(account: AccountEntity) => <Row id={account.id} name={account.name} testId={`reorder-account-${account.name}`} />}
    </GridList>
  );
}

export function ReorderAccountsScreen() {
  const { t } = useTranslation();
  const { data: accounts = [], isPending } = useAccounts();
  const onBudget = accounts.filter(a => !a.offbudget && !a.closed);
  const offBudget = accounts.filter(a => a.offbudget && !a.closed);
  const header = <Header back backLabel={t('More')} title={t('Reorder accounts')} />;
  if (isPending) return <Screen header={header}><Loading /></Screen>;
  if (onBudget.length + offBudget.length === 0) {
    return (
      <Screen header={header}>
        <Empty icon="accounts" title={t('No open accounts')} />
      </Screen>
    );
  }
  return (
    <Screen header={header} testId="reorder-accounts">
      <p className="s-hint" style={{ padding: '12px 16px 0' }}>{t('Press and hold a row, then drag it.')}</p>
      {onBudget.length > 0 && (
        <Section title={t('On budget')}>
          <AccountList label={t('On budget accounts')} accounts={onBudget} all={accounts} type={ONBUDGET_TYPE} />
        </Section>
      )}
      {offBudget.length > 0 && (
        <Section title={t('Off budget')}>
          <AccountList label={t('Off budget accounts')} accounts={offBudget} all={accounts} type={OFFBUDGET_TYPE} />
        </Section>
      )}
    </Screen>
  );
}
