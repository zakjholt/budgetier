// Actual's own phone screens, used as they are for features where Signal has
// no screen of its own yet. They read Signal's colours from the theme
// variables (theme/actualTheme.ts) and draw their headers into the slot.
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';

import { ProtectedRoute } from '@actual-app/web/src/auth/ProtectedRoute';
import { Permissions } from '@actual-app/web/src/auth/types';
import { UserAccessPage } from '@actual-app/web/src/components/admin/UserAccess/UserAccessPage';
import { UserDirectoryPage } from '@actual-app/web/src/components/admin/UserDirectory/UserDirectoryPage';
import { BankSyncStatus } from '@actual-app/web/src/components/BankSyncStatus';
import { EnableBankingCallback } from '@actual-app/web/src/components/EnableBankingCallback';
import { MobileBankSyncAccountEditPage } from '@actual-app/web/src/components/mobile/banksync/MobileBankSyncAccountEditPage';
import { MobileBankSyncPage } from '@actual-app/web/src/components/mobile/banksync/MobileBankSyncPage';
import { MobilePayeeEditPage } from '@actual-app/web/src/components/mobile/payees/MobilePayeeEditPage';
import { MobilePayeesPage } from '@actual-app/web/src/components/mobile/payees/MobilePayeesPage';
import { MobileRuleEditPage } from '@actual-app/web/src/components/mobile/rules/MobileRuleEditPage';
import { MobileRulesPage } from '@actual-app/web/src/components/mobile/rules/MobileRulesPage';
import { MobileScheduleEditPage } from '@actual-app/web/src/components/mobile/schedules/MobileScheduleEditPage';
import { MobileSchedulesPage } from '@actual-app/web/src/components/mobile/schedules/MobileSchedulesPage';
import { MobileTagEditPage } from '@actual-app/web/src/components/mobile/tags/MobileTagEditPage';
import { MobileTagsPage } from '@actual-app/web/src/components/mobile/tags/MobileTagsPage';
import { NotificationsPage } from '@actual-app/web/src/components/news/NotificationsPage';
import { Reports } from '@actual-app/web/src/components/reports';
import { useMultiuserEnabled } from '@actual-app/web/src/components/ServerContext';
import {
  AdvancedSettings,
  ExperimentalSettings,
  GeneralSettings,
  Settings,
  SettingsIndex,
} from '@actual-app/web/src/components/settings';

export function ActualRoutes({ slot }: { slot: ReactNode }) {
  const multiuserEnabled = useMultiuserEnabled();
  return (
    <div className="s-actual" data-testid="actual-screen">
      {slot}
      <BankSyncStatus />
      <Routes>
        <Route path="/reports/*" element={<Reports />} />
        <Route path="/rules" element={<MobileRulesPage />} />
        <Route path="/rules/:id" element={<MobileRuleEditPage />} />
        <Route path="/schedules" element={<MobileSchedulesPage />} />
        <Route path="/schedules/:id" element={<MobileScheduleEditPage />} />
        <Route path="/payees" element={<MobilePayeesPage />} />
        <Route path="/payees/:id" element={<MobilePayeeEditPage />} />
        <Route path="/tags" element={<MobileTagsPage />} />
        <Route path="/tags/:id" element={<MobileTagEditPage />} />
        <Route path="/bank-sync" element={<MobileBankSyncPage />} />
        <Route path="/bank-sync/account/:accountId/edit" element={<MobileBankSyncAccountEditPage />} />
        <Route path="/enablebanking/auth_callback" element={<EnableBankingCallback />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/settings" element={<Settings />}>
          <Route index element={<SettingsIndex />} />
          <Route path="general" element={<GeneralSettings />} />
          <Route path="schedules" element={<MobileSchedulesPage />} />
          <Route path="payees" element={<MobilePayeesPage />} />
          <Route path="tags" element={<MobileTagsPage />} />
          <Route path="rules" element={<MobileRulesPage />} />
          <Route path="bank-sync" element={<MobileBankSyncPage />} />
          <Route path="advanced" element={<AdvancedSettings />} />
          <Route path="experimental" element={<ExperimentalSettings />} />
        </Route>
        {multiuserEnabled && (
          <Route
            path="/user-directory"
            element={<ProtectedRoute permission={Permissions.ADMINISTRATOR} element={<UserDirectoryPage />} />}
          />
        )}
        {multiuserEnabled && (
          <Route
            path="/user-access"
            element={<ProtectedRoute permission={Permissions.ADMINISTRATOR} element={<UserAccessPage />} />}
          />
        )}
        <Route path="*" element={<Navigate to="/budget" replace />} />
      </Routes>
    </div>
  );
}
