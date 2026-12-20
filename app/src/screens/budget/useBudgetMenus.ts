// Opens Actual's budget menus (the same sheets desktop Actual's phone layout
// uses) for a category, a group, a month or the whole page. Logic follows
// desktop-client/src/components/mobile/budget.
import { useCallback } from 'react';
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

  const openBudgetMenu = useCallback(
    (category: CategoryEntity) => {
      const shared = {
        categoryId: category.id,
        month,
        onEditNotes: (id: string, m: string) =>
          openNotes(id, `${category.name} - ${monthUtils.format(m, "MMMM ''yy", locale)}`),
        onUpdateBudget: (amount: number) => {
          budgetAction({ month, type: 'budget-amount', args: { category: category.id, amount } });
          showUndoNotification({
            message: t('{{name}} budget is now {{amount}}.', { name: category.name, amount: format(amount, 'financial') }),
          });
        },
        onCopyLastMonthAverage: () => {
          budgetAction({ month, type: 'copy-single-last', args: { category: category.id } });
          showUndoNotification({ message: t("{{name}} budget is now last month's amount.", { name: category.name }) });
        },
        onSetMonthsAverage: (n: number) => {
          const type = ({ 3: 'set-single-3-avg', 6: 'set-single-6-avg', 12: 'set-single-12-avg' } as const)[n as 3 | 6 | 12];
          if (!type) return;
          budgetAction({ month, type, args: { category: category.id } });
          showUndoNotification({ message: t('{{name}} budget is now its {{n}} month average.', { name: category.name, n }) });
        },
        onApplyBudgetTemplate: () => {
          void goalFill
            .capFor(category.id, month)
            .then(({ gets, budgeted }) => {
              if (gets <= budgeted) {
                showUndoNotification({ message: t('{{name}} already has what its goal can get under your limit.', { name: category.name }) });
                return;
              }
              budgetAction({ month, type: 'budget-amount', args: { category: category.id, amount: gets } });
              showUndoNotification({ message: t('{{name}} budget is now {{amount}}, from its goal.', { name: category.name, amount: format(gets, 'financial') }) });
            })
            .catch(e => showError(t('Couldn’t work out {{name}}’s goal.', { name: category.name }), e));
        },
      };
      if (budgetType === 'envelope') {
        dispatch(pushModal({ modal: { name: 'envelope-budget-menu', options: shared } }));
      } else {
        dispatch(
          pushModal({
            modal: {
              name: 'tracking-budget-menu',
              options: {
                ...shared,
                onCopyUntilYearEnd: () =>
                  void changes.runBudgetAction(
                    { month, type: 'copy-until-year-end', args: { category: category.id } },
                    {
                      title: t('Copy {{name}} to every month until the end of the year?', { name: category.name }),
                      label: t('Copy {{name}} until the end of the year', { name: category.name }),
                      done: t('{{name}} budget copied until the end of the year.', { name: category.name }),
                      source: 'category-menu',
                      budgetType,
                    },
                  ),
              },
            },
          } as never),
        );
      }
    },
    [budgetAction, budgetType, changes, dispatch, format, goalFill, locale, month, openNotes, showError, showUndoNotification, t],
  );

  const openBalanceMenu = useCallback(
    (category: CategoryEntity, balance: number) => {
      const onCarryover = (flag: boolean) => budgetAction({ month, type: 'carryover', args: { category: category.id, flag } });
      if (category.is_income && budgetType === 'envelope') {
        dispatch(
          pushModal({
            modal: {
              name: 'envelope-income-balance-menu',
              options: {
                month,
                categoryId: category.id,
                onCarryover,
                onShowActivity: () => navigate(`/categories/${category.id}?month=${month}`),
              },
            },
          }),
        );
        return;
      }
      if (budgetType === 'tracking') {
        dispatch(pushModal({ modal: { name: 'tracking-balance-menu', options: { month, categoryId: category.id, onCarryover } } }));
        return;
      }
      const root = 'envelope-balance-menu';
      dispatch(
        pushModal({
          modal: {
            name: root,
            options: {
              month,
              categoryId: category.id,
              onCarryover,
              onTransfer: () =>
                dispatch(
                  pushModal({
                    modal: {
                      name: 'transfer',
                      options: {
                        title: category.name,
                        categoryId: category.id,
                        month,
                        amount: balance || 0,
                        showToBeBudgeted: true,
                        onSubmit: (amount: number, to: string) => {
                          budgetAction({ month, type: 'transfer-category', args: {
                            amount,
                            from: category.id,
                            to,
                            currencyCode: format.currency.code,
                          } });
                          dispatch(collapseModals({ rootModalName: root }));
                          showUndoNotification({
                            message: t('Moved {{amount}} from {{from}} to {{to}}.', {
                              amount: format(amount, 'financial'),
                              from: category.name,
                              to: to === 'to-budget' ? t('To budget') : byId(to)?.name,
                            }),
                          });
                        },
                      },
                    },
                  } as never),
                ),
              onCover: () => {
                // The step-by-step cover screen, for just this category.
                dispatch(collapseModals({ rootModalName: root }));
                navigate('/budget/cover', { state: { month, ids: [category.id] } });
              },
              onFundGoal: (amount: number) => {
                budgetAction({ month, type: 'transfer-available', args: { amount, category: category.id } });
                dispatch(collapseModals({ rootModalName: root }));
                showUndoNotification({
                  message: t('Moved {{amount}} to {{name}}.', { amount: format(amount, 'financial'), name: category.name }),
                });
              },
            },
          },
        }),
      );
    },
    [budgetAction, budgetType, byId, dispatch, format, month, navigate, showUndoNotification, t],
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
  const fillGoal = useCallback(
    (category: CategoryEntity, amount: number) => {
      budgetAction({ month, type: 'budget-amount', args: { category: category.id, amount } });
      showUndoNotification({ message: t('{{name}} budget is now {{amount}}, from its goal.', { name: category.name, amount: format(amount, 'financial') }) });
    },
    [budgetAction, format, month, showUndoNotification, t],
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
    openBudgetMenu,
    openBalanceMenu,
    openMonthNotes,
    openPageMenu,
    openNewGroup,
    toggleHidden: () => setShowHidden(!showHidden),
    openNewCategory,
    openCoverOverbudgeted,
  };
}
