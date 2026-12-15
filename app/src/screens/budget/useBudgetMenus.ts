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
  useSortCategoriesMutation,
} from '@actual-app/web/src/budget';
import { closeBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFeatureFlag } from '@actual-app/web/src/hooks/useFeatureFlag';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { useLocalPref } from '@actual-app/web/src/hooks/useLocalPref';
import { useUndo } from '@actual-app/web/src/hooks/useUndo';
import { collapseModals, pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

export type BudgetType = 'envelope' | 'tracking';

type BudgetAction = Parameters<ReturnType<typeof useBudgetActions>['mutate']>[0];

export function useBudgetMenus({ month, budgetType }: { month: string; budgetType: BudgetType }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const locale = useLocale();
  const format = useFormat();
  const { showUndoNotification } = useUndo();
  const goalTemplatesEnabled = useFeatureFlag('goalTemplatesEnabled');
  const { data: { list: categories, grouped: groups } = { list: [], grouped: [] } } = useCategories();
  const applyBudgetAction = useBudgetActions();
  const createCategory = useCreateCategoryMutation();
  const saveCategory = useSaveCategoryMutation();
  const deleteCategory = useDeleteCategoryMutation();
  const createCategoryGroup = useCreateCategoryGroupMutation();
  const saveCategoryGroup = useSaveCategoryGroupMutation();
  const deleteCategoryGroup = useDeleteCategoryGroupMutation();
  const sortCategories = useSortCategoriesMutation();
  const [showHidden, setShowHidden] = useLocalPref('budget.showHiddenCategories');

  const byId = useCallback((id: string) => categories.find(c => c.id === id) as CategoryEntity, [categories]);

  // Every budget change goes through Actual's typed action, so a wrong
  // action name or a missing amount fails the type check, not the budget.
  const budgetAction = useCallback((action: BudgetAction) => applyBudgetAction.mutate(action), [applyBudgetAction]);
  // Actual's own month menu and budget summary sheets call back with
  // (month, type, args) and loosely typed arguments; they hand over Actual's
  // own action names, so they are passed through as they are.
  const modalBudgetAction = useCallback(
    (m: string, type: string, args: unknown) => budgetAction({ month: m, type, args } as BudgetAction),
    [budgetAction],
  );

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
              onApplyBudgetTemplatesInGroup: async (cats: string[]) => {
                budgetAction({ month, type: 'apply-multiple-templates', args: { categories: cats } });
              },
              onSortCategories: (groupId: string, direction: 'asc' | 'desc') => sortCategories.mutate({ groupId, direction } as never),
            },
          },
        } as never),
      );
    },
    [applyBudgetAction, deleteCategoryGroup, dispatch, month, openNewCategory, openNotes, saveCategoryGroup, sortCategories],
  );

  const openCategoryMenu = useCallback(
    (category: CategoryEntity) => {
      const canEditAutomations = goalTemplatesEnabled && !(category.is_income && budgetType !== 'tracking');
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
    [budgetType, deleteCategory, dispatch, goalTemplatesEnabled, month, navigate, openNotes, saveCategory],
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
          budgetAction({ month, type: 'apply-single-category-template', args: { category: category.id } });
          showUndoNotification({ message: t('Applied the budget template for {{name}}.', { name: category.name }) });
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
                onCopyUntilYearEnd: () => {
                  budgetAction({ month, type: 'copy-until-year-end', args: { category: category.id } });
                  showUndoNotification({ message: t('{{name}} budget copied until the end of the year.', { name: category.name }) });
                },
              },
            },
          } as never),
        );
      }
    },
    [budgetAction, budgetType, dispatch, format, locale, month, openNotes, showUndoNotification, t],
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

  const openMonthMenu = useCallback(() => {
    dispatch(
      pushModal({
        modal: {
          name: `${budgetType}-budget-month-menu`,
          options: {
            month,
            onBudgetAction: modalBudgetAction,
            onEditNotes: (m: string) => openNotes(`budget-${m}`, monthUtils.format(m, "MMMM ''yy", locale)),
          },
        },
      } as never),
    );
  }, [modalBudgetAction, budgetType, dispatch, locale, month, openNotes]);

  const openSummary = useCallback(() => {
    if (budgetType === 'tracking') {
      dispatch(pushModal({ modal: { name: 'tracking-budget-summary', options: { month } } }));
    } else {
      dispatch(pushModal({ modal: { name: 'envelope-budget-summary', options: { month, onBudgetAction: modalBudgetAction } } } as never));
    }
  }, [modalBudgetAction, budgetType, dispatch, month]);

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

  // Fills one category with Actual's own template engine, the same call as
  // desktop's "Apply budget template", so priorities and limits behave alike.
  const fillGoal = useCallback(
    (category: CategoryEntity) => {
      budgetAction({ month, type: 'apply-single-category-template', args: { category: category.id } });
      showUndoNotification({ message: t('Filled {{name}} from its goal.', { name: category.name }) });
    },
    [budgetAction, month, showUndoNotification, t],
  );

  return {
    groups,
    categories,
    showHidden: !!showHidden,
    goalsEnabled: !!goalTemplatesEnabled,
    fillGoal,
    budgetAction,
    openGroupMenu,
    openCategoryMenu,
    openBudgetMenu,
    openBalanceMenu,
    openMonthMenu,
    openSummary,
    openPageMenu,
    openNewGroup,
    toggleHidden: () => setShowHidden(!showHidden),
    openNewCategory,
    openCoverOverbudgeted,
  };
}
