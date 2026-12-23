// Opens Actual's budget menus (the same sheets desktop Actual's phone layout
// uses) for a category, a group, a month or the whole page. Logic follows
// desktop-client/src/components/mobile/budget. A category's amount, moving
// money and rollover are Budgetier's own, in the category sheet.
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { send } from '@actual-app/core/platform/client/connection';
import * as monthUtils from '@actual-app/core/shared/months';
import type { CategoryEntity, CategoryGroupEntity } from '@actual-app/core/types/models';

import {
  useBudgetActions,
  useCreateCategoryGroupMutation,
  useCreateCategoryMutation,
  useDeleteCategoryGroupMutation,
  useDeleteCategoryMutation,
  useSaveCategoryGroupMutation,
  useSaveCategoryMutation,
} from '@actual-app/web/src/budget';
import { closeBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { useUndo } from '@actual-app/web/src/hooks/useUndo';
import { collapseModals, pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { useChanges } from '../../changes/ChangesProvider';
import { useGoalFill } from '../../goals/useGoalFill';
import { useShowError } from '../../ui/errors';

import type { GroupActions } from './GroupOptions';

export type BudgetType = 'envelope' | 'tracking';

type BudgetAction = Parameters<ReturnType<typeof useBudgetActions>['mutate']>[0];

export function useBudgetMenus({ month, budgetType }: { month: string; budgetType: BudgetType }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const locale = useLocale();
  const format = useFormat();
  const showError = useShowError();
  const { showUndoNotification } = useUndo();
  const changes = useChanges();
  // Goals are always offered: the first one saved turns on Actual's goal setting for the budget.
  const goalFill = useGoalFill(budgetType);
  const { data: { list: categories, grouped: groups } = { list: [], grouped: [] } } = useCategories();
  const applyBudgetAction = useBudgetActions();
  const createCategory = useCreateCategoryMutation();
  const saveCategory = useSaveCategoryMutation();
  const deleteCategory = useDeleteCategoryMutation();
  const createCategoryGroup = useCreateCategoryGroupMutation();
  const saveCategoryGroup = useSaveCategoryGroupMutation();
  const deleteCategoryGroup = useDeleteCategoryGroupMutation();
  const [showHidden, setShowHidden] = useLocalPref('budget.showHiddenCategories');

  const byId = useCallback((id: string) => categories.find(c => c.id === id) as CategoryEntity, [categories]);

  // Every budget change goes through Actual's typed action, so a wrong
  // action name or a missing amount fails the type check, not the budget.
  const budgetAction = useCallback((action: BudgetAction) => applyBudgetAction.mutate(action), [applyBudgetAction]);
  const saveNotes = useCallback(async (id: string, note: string) => {
    await send('notes-save', { id, note });
  }, []);

  const openNotes = useCallback(
    (id: string, name: string) => {
      dispatch(pushModal({ modal: { name: 'notes', options: { id, name, onSave: saveNotes } } }));
    },
    [dispatch, saveNotes],
  );

  const openNewCategory = useCallback(
    (groupId: string, isIncome: boolean) => {
      dispatch(
        pushModal({
          modal: {
            name: 'new-category',
            options: {
              onValidate: (name: string) => (!name ? t('Name is required.') : null),
              onSubmit: async (name: string) => {
                createCategory.mutate(
                  { name, groupId, isIncome, isHidden: false },
                  { onSettled: () => dispatch(collapseModals({ rootModalName: 'category-group-menu' })) },
                );
              },
            },
          },
        }),
      );
    },
    [createCategory, dispatch, t],
  );

  const openNewGroup = useCallback(() => {
    dispatch(
      pushModal({
        modal: {
          name: 'new-category-group',
          options: {
            onValidate: (name: string) => (!name ? t('Name is required.') : null),
            onSubmit: async (name: string) => {
              createCategoryGroup.mutate(
                { name },
                { onSettled: () => dispatch(collapseModals({ rootModalName: 'budget-page-menu' })) },
              );
            },
          },
        },
      }),
    );
  }, [createCategoryGroup, dispatch, t]);

  const openGroupMenu = useCallback(
    (group: CategoryGroupEntity) => {
      dispatch(
        pushModal({
          modal: {
            name: 'category-group-menu',
            options: {
              groupId: group.id,
              onSave: (g: CategoryGroupEntity) => saveCategoryGroup.mutate({ group: g }),
              onAddCategory: openNewCategory,
              onEditNotes: (id: string) => openNotes(id, group.name),
              onDelete: (groupId: string, transferId?: string) => {
                dispatch(collapseModals({ rootModalName: 'category-group-menu' }));
                deleteCategoryGroup.mutate({ id: groupId, transferId });
              },
              // Both show what they change first, and are kept in Recent changes.
              onApplyBudgetTemplatesInGroup: async (cats: string[]) => {
                await goalFill.fill(month, 'all', 'group-menu', { name: group.name, ids: cats });
              },
              onSortCategories: (groupId: string, direction: 'asc' | 'desc') =>
                void changes.runBudgetAction(
                  { month, type: 'sort-categories', args: { groupId, direction } },
                  {
                    title: direction === 'asc' ? t('Sort {{group}} A to Z?', { group: group.name }) : t('Sort {{group}} Z to A?', { group: group.name }),
                    label: direction === 'asc' ? t('Sort {{group}} A to Z', { group: group.name }) : t('Sort {{group}} Z to A', { group: group.name }),
                    done: t('Sorted {{group}}.', { group: group.name }),
                    source: 'group-menu',
                    budgetType,
                  },
                ),
            },
          },
        } as never),
      );
    },
    [budgetType, changes, deleteCategoryGroup, dispatch, goalFill, month, openNewCategory, openNotes, saveCategoryGroup, t],
  );

  const openCategoryMenu = useCallback(
    (category: CategoryEntity) => {
      const canEditAutomations = !(category.is_income && budgetType !== 'tracking');
      dispatch(
        pushModal({
          modal: {
            name: 'category-menu',
            options: {
              categoryId: category.id,
              onSave: (c: CategoryEntity) => saveCategory.mutate({ category: c }),
              onEditNotes: (id: string) => openNotes(id, category.name),
              onDelete: (categoryId: string, transferId?: string) => {
                dispatch(collapseModals({ rootModalName: 'category-menu' }));
                deleteCategory.mutate({ id: categoryId, transferId });
              },
              ...(canEditAutomations && {
                // Opens Budgetier's goals screen, which keeps goals in the
                // category's notes and links to automations when it uses them.
                onEditAutomations: (categoryId: string) => {
                  dispatch(collapseModals({ rootModalName: 'category-menu' }));
                  navigate(`/categories/${categoryId}/goals?month=${month}`);
                },
              }),
            },
          },
        } as never),
      );
    },
    [budgetType, deleteCategory, dispatch, month, navigate, openNotes, saveCategory],
  );

  const openMonthNotes = useCallback(
    () => openNotes(`budget-${month}`, monthUtils.format(month, "MMMM ''yy", locale)),
    [locale, month, openNotes],
  );

  const openPageMenu = useCallback(() => {
    dispatch(
      pushModal({
        modal: {
          name: 'budget-page-menu',
          options: {
            onAddCategoryGroup: openNewGroup,
            onToggleHiddenCategories: () => setShowHidden(!showHidden),
            onSwitchBudgetFile: () => void dispatch(closeBudget()),
          },
        },
      }),
    );
  }, [dispatch, openNewGroup, setShowHidden, showHidden]);

  const openCoverOverbudgeted = useCallback(
    (toBudget: number) => {
      dispatch(
        pushModal({
          modal: {
            name: 'cover',
            options: {
              title: t('Cover overbudgeting'),
              month,
              amount: toBudget,
              showToBeBudgeted: false,
              onSubmit: (amount: number, categoryId: string) => {
                budgetAction({ month, type: 'cover-overbudgeted', args: { category: categoryId, amount, currencyCode: format.currency.code } });
                showUndoNotification({ message: t('Covered the overbudgeting from {{name}}.', { name: byId(categoryId)?.name }) });
              },
            },
          },
        } as never),
      );
    },
    [budgetAction, byId, dispatch, format.currency.code, month, showUndoNotification, t],
  );

  // Budgets a category from its goal card: the amount Budgetier's fill would
  // give it under the limit, or all its goal asks for when the person says so.
  // It's the same save as typing the amount in the sheet, so both are kept
  // in Recent changes with one Undo.
  const fillGoal = useCallback(
    (category: CategoryEntity, amount: number) =>
      void changes
        .applyNow([{ month, type: 'budget-amount', args: { category: category.id, amount } }], {
          label: t('Budget {{name}} from its goal', { name: category.name }),
          done: t('{{name}} budget is now {{amount}}, from its goal.', { name: category.name, amount: format(amount, 'financial') }),
          source: 'category-menu',
          month,
        })
        .catch(e => showError(t('Couldn’t budget {{name}} from its goal. Nothing changed.', { name: category.name }), e)),
    [changes, format, month, showError, t],
  );

  // Budgetier's group sheet: the same steps Actual's group menu had.
  const groupActions: GroupActions = useMemo(
    () => ({
      addCategory: (groupId: string, name: string, isIncome: boolean) => createCategory.mutateAsync({ name, groupId, isIncome, isHidden: false }),
      saveGroup: (group: CategoryGroupEntity) => saveCategoryGroup.mutateAsync({ group }),
      deleteGroup: (id: string) => deleteCategoryGroup.mutate({ id }),
      sort: (group: CategoryGroupEntity, direction: 'asc' | 'desc') =>
        void changes.runBudgetAction(
          { month, type: 'sort-categories', args: { groupId: group.id, direction } },
          {
            title: direction === 'asc' ? t('Sort {{group}} A to Z?', { group: group.name }) : t('Sort {{group}} Z to A?', { group: group.name }),
            label: direction === 'asc' ? t('Sort {{group}} A to Z', { group: group.name }) : t('Sort {{group}} Z to A', { group: group.name }),
            done: t('Sorted {{group}}.', { group: group.name }),
            source: 'group-menu',
            budgetType,
          },
        ),
      fillGoals: (group: CategoryGroupEntity) => {
        const ids = (group.categories ?? []).filter(c => !c.hidden).map(c => c.id);
        void goalFill.fill(month, 'all', 'group-menu', { name: group.name, ids });
      },
    }),
    [budgetType, changes, createCategory, deleteCategoryGroup, goalFill, month, saveCategoryGroup, t],
  );

  return {
    groups,
    categories,
    showHidden: !!showHidden,
    goalsEnabled: true,
    goalFill,
    fillGoal,
    budgetAction,
    openGroupMenu,
    openCategoryMenu,
    openMonthNotes,
    openPageMenu,
    openNewGroup,
    toggleHidden: () => setShowHidden(!showHidden),
    openNewCategory,
    openCoverOverbudgeted,
    saveCategory: (c: CategoryEntity) => saveCategory.mutateAsync({ category: c }),
    groupActions,
    deleteCategory: (id: string) => deleteCategory.mutate({ id }),
  };
}
