// The budget's own menu, titled with its name: the few things you do to the
// budget as a whole, in one place.
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { closeBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useServerURL } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { useDispatch } from '@actual-app/web/src/redux';
import { signOut } from '@actual-app/web/src/users/usersSlice';

import { ActionSheet, type SheetAction } from '../../ui/Sheet';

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
  const dispatch = useDispatch();
  const [budgetName] = useMetadataPref('budgetName');
  const [privacy, setPrivacy] = useSyncedPref('isPrivacyEnabled');
  const serverURL = useServerURL();
  const privacyOn = String(privacy) === 'true';

  const actions: SheetAction[] = [
    { key: 'group', label: t('Add a category group'), icon: 'plus', onSelect: onAddGroup },
    { key: 'hidden', label: showHidden ? t('Hide hidden categories') : t('Show hidden categories'), icon: showHidden ? 'eyeOff' : 'eye', onSelect: onToggleHidden },
    { key: 'reorder', label: t('Reorder categories'), icon: 'grip', onSelect: () => navigate('/reorder/categories') },
    { key: 'changes', label: t('Recent changes'), icon: 'history', onSelect: () => navigate('/changes') },
    { key: 'privacy', label: privacyOn ? t('Show amounts') : t('Hide amounts'), icon: privacyOn ? 'eye' : 'eyeOff', onSelect: () => setPrivacy(privacyOn ? 'false' : 'true') },
    { key: 'switch', label: t('Switch budget'), icon: 'file', onSelect: () => void dispatch(closeBudget()) },
    { key: 'settings', label: t('Settings'), icon: 'settings', onSelect: () => navigate('/preferences') },
  ];
  if (serverURL) actions.push({ key: 'signout', label: t('Sign out'), icon: 'logout', danger: true, onSelect: () => void dispatch(signOut()) });

  return <ActionSheet title={budgetName || t('Budget')} actions={actions} onClose={onClose} testId="budget-menu" />;
}
