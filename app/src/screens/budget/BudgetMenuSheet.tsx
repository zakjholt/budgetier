// The budget's own menu, titled with its name: the few things you do to the
// budget screen as a whole. Switching budgets, Settings and signing out live
// in More, so each has one home; Recent changes and Hide amounts stay here
// too, since bulk changes and prying eyes start on this screen.
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';

import { ActionSheet, type SheetAction } from '../../ui/Sheet';
import { useHideAmounts } from '../settings/hideAmounts';

export function BudgetMenuSheet({
  showHidden,
  onToggleHidden,
  onAddGroup,
  onClose,
}: {
  showHidden: boolean;
  onToggleHidden: () => void;
  onAddGroup: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [budgetName] = useMetadataPref('budgetName');
  const [privacyOn, setPrivacy] = useHideAmounts();

  const actions: SheetAction[] = [
    { key: 'group', label: t('Add a category group'), icon: 'plus', onSelect: onAddGroup },
    { key: 'hidden', label: showHidden ? t('Hide hidden categories') : t('Show hidden categories'), icon: showHidden ? 'eyeOff' : 'eye', onSelect: onToggleHidden },
    { key: 'reorder', label: t('Reorder categories'), icon: 'grip', onSelect: () => navigate('/reorder/categories') },
    { key: 'changes', label: t('Recent changes'), icon: 'history', onSelect: () => navigate('/changes') },
    { key: 'privacy', label: privacyOn ? t('Show amounts') : t('Hide amounts'), icon: privacyOn ? 'eye' : 'eyeOff', onSelect: () => setPrivacy(!privacyOn) },
  ];

  return <ActionSheet title={budgetName || t('Budget')} actions={actions} onClose={onClose} testId="budget-menu" />;
}
