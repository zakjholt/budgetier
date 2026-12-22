// The open budget: five tabs (Budget, Accounts, Add, Reports, More) built in
// Signal's design, plus Actual's own phone screens for the long tail of
// features (rules, schedules, payees, tags, bank sync, settings, report
// editors), shown in Signal's colours.
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, Route, Routes, useHref, useLocation, useNavigate, useNavigationType } from 'react-router';

import * as undo from '@actual-app/core/platform/client/undo';

import { sync } from '@actual-app/web/src/app/appSlice';
import { FeatureErrorFallback } from '@actual-app/web/src/components/FeatureErrorFallback';
import { MobilePageHeaderProvider, MobilePageHeaderSlot } from '@actual-app/web/src/components/Page';
import { useAutomaticBankSync } from '@actual-app/web/src/hooks/useAutomaticBankSync';
import { ScrollProvider } from '@actual-app/web/src/hooks/useScrollListener';
import { useDispatch } from '@actual-app/web/src/redux';

import { AssistantProvider } from '../assistant/AssistantProvider';
import { AskSheet } from '../assistant/AskSheet';
import { ReviewScreen } from '../assistant/ReviewScreen';
import { haptic } from '../ui/haptics';
import { Icon } from '../ui/icons';
import type { IconName } from '../ui/icons';

import { AccountScreen } from './accounts/AccountScreen';
import { AccountsScreen } from './accounts/AccountsScreen';
import { ActualRoutes } from './actual/ActualRoutes';
import { ChangeEntryScreen, RecentChangesScreen } from './changes/RecentChangesScreen';
import { ChangesProvider } from '../changes/ChangesProvider';
import { WidgetBridge, widgetsSupported } from '../views/widgets';
import { BillForm } from './bills/BillForm';
import { BillScreen } from './bills/BillScreen';
import { BillsScreen } from './bills/BillsScreen';
import { RulesScreen } from './rules/RulesScreen';
import { AppearanceScreen } from './settings/AppearanceScreen';
import { AssistantSettingsScreen } from './settings/AssistantSettingsScreen';
import { AboutScreen } from './settings/AboutScreen';
import { BudgetHomeScreen } from './settings/BudgetHomeScreen';
import { FolderCheckScreen } from './settings/FolderCheckScreen';
import { ApiKeysScreen, BudgetTypeScreen, EncryptionScreen, FormatScreen, SignInMethodScreen } from './settings/BudgetFileSettings';
import { EarlyFeaturesScreen } from './settings/EarlyFeaturesScreen';
import { ModelPickerScreen } from './settings/ModelPickerScreen';
import { SettingsScreen } from './settings/SettingsScreen';
import { EmailScreen } from '../receipts/EmailScreen';
import { ReceiptsScreen } from '../receipts/ReceiptsScreen';
import { ScanScreen } from '../receipts/scan/ScanScreen';
import { GoalsScreen } from '../goals/GoalsScreen';
import { GoalLimitScreen } from '../goals/GoalLimitScreen';
import { GoalPlanScreen } from '../goals/GoalPlanScreen';
import { useReceiptAutoCheck } from '../receipts/useAutoCheck';
import { useHomeValueAutoCheck } from '../homevalues/useAutoCheck';
import { HomeScreen } from './homevalues/HomeScreen';
import { HomeValuesScreen } from './homevalues/HomeValuesScreen';

import { DashboardEditScreen, DashboardsScreen } from './dashboards/DashboardsScreen';
import { ReorderAccountsScreen, ReorderCategoriesScreen } from './reorder/ReorderScreen';
import { BudgetScreen } from './budget/BudgetScreen';
import { EdgeSwipeBack } from '../ui/EdgeSwipeBack';

import { CoverScreen } from './budget/CoverScreen';
import { AssignScreen } from './budget/AssignScreen';
import { BanksScreen } from '../banks/BanksScreen';
import { LinkBankScreen } from '../banks/LinkBankScreen';
import { MoreScreen } from './more/MoreScreen';
import { useNeedsYou } from './more/needsYou';
import { ReportCategoriesScreen } from './reports/ReportCategoriesScreen';
import { ReportCategoryScreen } from './reports/ReportCategoryScreen';
import { ReportsScreen } from './reports/ReportsScreen';
import { TransactionScreen } from './transaction/TransactionScreen';

function UndoUrl() {
  const location = useLocation();
  const href = useHref(location);
  useEffect(() => {
    undo.setUndoState('url', href);
  }, [href]);
  return null;
}

// Each tab claims the screens you reach from it, so it stays lit (and moving
// between them slides instead of fading) while you're inside.
const tabs: Array<{ to: string; label: string; icon: IconName; match: RegExp }> = [
  { to: '/budget', label: 'Budget', icon: 'budget', match: /^\/(budget|categories|goals|reorder\/categories)/ },
  { to: '/accounts', label: 'Accounts', icon: 'accounts', match: /^\/(accounts|reorder\/accounts)/ },
  { to: '/transactions/new', label: 'Add', icon: 'plus', match: /^\/transactions\/new/ },
  { to: '/reports', label: 'Reports', icon: 'reports', match: /^\/(reports|dashboards)/ },
  {
    to: '/more',
    label: 'More',
    icon: 'more',
    match: /^\/(more|bills|schedules|rules|payees|tags|connections|banks|receipts|email|bank-sync|changes|preferences|settings|server|notifications|user-)/,
  },
];

export function TabBar() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const needs = useNeedsYou();
  return (
    <nav className="s-tabbar" aria-label={t('Main')}>
      {tabs.map(tab => {
        const active = tab.match.test(location.pathname);
        if (tab.icon === 'plus') {
          return (
            <button
              key={tab.to}
              type="button"
              className="s-tab s-tab-add"
              onClick={() => {
                haptic('tap');
                const account = location.pathname.match(/^\/accounts\/([^/]+)/)?.[1];
                const category = location.pathname.match(/^\/categories\/([^/]+)/)?.[1];
                const params = new URLSearchParams();
                if (account && !['onbudget', 'offbudget', 'uncategorized', 'closed'].includes(account)) params.set('account', account);
                if (category && category !== 'uncategorized') params.set('category', category);
                navigate(`/transactions/new${params.size ? `?${params}` : ''}`);
              }}
            >
              <span className="s-tab-add-icon">
                <Icon name="plus" size={20} />
              </span>
              {t(tab.label)}
            </button>
          );
        }
        return (
          <Link
            key={tab.to}
            to={tab.to}
            className="s-tab"
            aria-current={active ? 'page' : undefined}
            onClick={() => {
              if (!active) haptic('tick');
            }}
          >
            <span className="s-tab-icon">
              <Icon name={tab.icon} size={22} />
              {tab.to === '/more' && needs.any && <span className="s-tab-dot" data-testid="more-dot" />}
            </span>
            {t(tab.label)}
          </Link>
        );
      })}
    </nav>
  );
}

const tabOf = (path: string) => tabs.findIndex(tab => tab.match.test(path));

/**
 * How the screen that just opened comes in: from the right when going
 * forward, from the left when going back, and a quick fade when switching
 * tabs. Same screen with new search terms, or a replaced address, doesn't
 * move.
 */
function useScreenMotion() {
  const location = useLocation();
  const type = useNavigationType();
  const last = useRef({ path: location.pathname, motion: 'none' });
  if (last.current.path !== location.pathname) {
    const from = tabOf(last.current.path);
    const to = tabOf(location.pathname);
    const motion =
      type === 'REPLACE'
        ? 'none'
        : from !== to && tabs.some(tab => tab.to === location.pathname)
          ? 'tab'
          : type === 'POP'
            ? 'back'
            : 'forward';
    last.current = { path: location.pathname, motion };
  }
  return { key: location.pathname, motion: last.current.motion };
}

function Guard({ children }: { children: ReactNode }) {
  const location = useLocation();
  return (
    <ErrorBoundary FallbackComponent={FeatureErrorFallback} resetKeys={[location.pathname]}>
      {children}
    </ErrorBoundary>
  );
}

export function Finances() {
  const dispatch = useDispatch();
  const location = useLocation();
  const scrollableRef = useRef<HTMLDivElement>(null);

  useAutomaticBankSync();
  // Templates stay where Zak keeps them. Desktop Actual moves note templates
  // into budget automations when goals are turned on; Budgetier leaves that
  // to desktop, so an older desktop or web app never loses sight of them.
  useReceiptAutoCheck();
  useHomeValueAutoCheck();

  useEffect(() => {
    // Sync once the budget is open, as desktop Actual does.
    const timer = setTimeout(() => void dispatch(sync()), 100);
    return () => clearTimeout(timer);
  }, [dispatch]);

  const hideTabs = /^\/transactions\//.test(location.pathname);
  const motion = useScreenMotion();

  return (
    <ChangesProvider>
    <AssistantProvider>
    <ScrollProvider isDisabled={false} scrollableRef={scrollableRef}>
      <MobilePageHeaderProvider>
        <UndoUrl />
        <EdgeSwipeBack />
        {widgetsSupported() && <WidgetBridge />}
        <div className="s-app-body" ref={scrollableRef}>
          <div key={motion.key} className={`s-motion s-motion-${motion.motion}`}>
          <Routes>
            <Route path="/" element={<Navigate to="/budget" replace />} />
            <Route path="/budget" element={<Guard><BudgetScreen /></Guard>} />
            <Route path="/budget/cover" element={<Guard><CoverScreen /></Guard>} />
            <Route path="/budget/assign" element={<Guard><AssignScreen /></Guard>} />
            <Route path="/accounts" element={<Guard><AccountsScreen /></Guard>} />
            <Route path="/accounts/:id" element={<Guard><AccountScreen /></Guard>} />
            <Route path="/categories/:id" element={<Guard><AccountScreen /></Guard>} />
            <Route path="/categories/:id/goals" element={<Guard><GoalsScreen /></Guard>} />
            <Route path="/goals" element={<Guard><GoalPlanScreen /></Guard>} />
            <Route path="/goals/limit" element={<Guard><GoalLimitScreen /></Guard>} />
            <Route path="/transactions/:transactionId" element={<Guard><TransactionScreen /></Guard>} />
            <Route path="/reports" element={<Guard><ReportsScreen /></Guard>} />
            <Route path="/reports/categories" element={<Guard><ReportCategoriesScreen /></Guard>} />
            <Route path="/reports/category/:id" element={<Guard><ReportCategoryScreen /></Guard>} />
            <Route path="/more" element={<Guard><MoreScreen /></Guard>} />
            <Route path="/changes" element={<Guard><RecentChangesScreen /></Guard>} />
            <Route path="/changes/:id" element={<Guard><ChangeEntryScreen /></Guard>} />
            <Route path="/reorder/categories" element={<Guard><ReorderCategoriesScreen /></Guard>} />
            <Route path="/reorder/accounts" element={<Guard><ReorderAccountsScreen /></Guard>} />
            <Route path="/dashboards" element={<Guard><DashboardsScreen /></Guard>} />
            <Route path="/dashboards/:id" element={<Guard><DashboardEditScreen /></Guard>} />
            <Route path="/receipts" element={<Guard><ReceiptsScreen /></Guard>} />
            <Route path="/receipts/scan" element={<Guard><ScanScreen /></Guard>} />
            <Route path="/email/:messageId" element={<Guard><EmailScreen /></Guard>} />
            <Route path="/bills" element={<Guard><BillsScreen /></Guard>} />
            <Route path="/bills/new" element={<Guard><BillForm /></Guard>} />
            <Route path="/bills/:id" element={<Guard><BillScreen /></Guard>} />
            <Route path="/bills/:id/edit" element={<Guard><BillForm /></Guard>} />
            {/* Actual's editors go back to these lists after saving. */}
            <Route path="/schedules" element={<Guard><BillsScreen /></Guard>} />
            <Route path="/rules" element={<Guard><RulesScreen /></Guard>} />
            <Route path="/settings/rules" element={<Guard><RulesScreen /></Guard>} />
            <Route path="/banks" element={<Guard><BanksScreen /></Guard>} />
            <Route path="/banks/link" element={<Guard><LinkBankScreen /></Guard>} />
            {/* Older addresses for bank sync, Actual's list included, now open Banks. */}
            <Route path="/connections" element={<Navigate to="/banks" replace />} />
            <Route path="/bank-sync" element={<Navigate to="/banks" replace />} />
            <Route path="/settings/bank-sync" element={<Navigate to="/banks" replace />} />
            <Route path="/home-values" element={<Guard><HomeValuesScreen /></Guard>} />
            <Route path="/home-values/new" element={<Guard><HomeScreen /></Guard>} />
            <Route path="/home-values/:accountId" element={<Guard><HomeScreen /></Guard>} />
            <Route path="/preferences" element={<Guard><SettingsScreen /></Guard>} />
            <Route path="/preferences/appearance" element={<Guard><AppearanceScreen /></Guard>} />
            <Route path="/preferences/format" element={<Guard><FormatScreen /></Guard>} />
            <Route path="/preferences/budget-type" element={<Guard><BudgetTypeScreen /></Guard>} />
            <Route path="/preferences/encryption" element={<Guard><EncryptionScreen /></Guard>} />
            <Route path="/preferences/early" element={<Guard><EarlyFeaturesScreen /></Guard>} />
            <Route path="/preferences/about" element={<Guard><AboutScreen /></Guard>} />
            <Route path="/preferences/folder-check" element={<Guard><FolderCheckScreen /></Guard>} />
            <Route path="/preferences/home" element={<Guard><BudgetHomeScreen /></Guard>} />
            <Route path="/server/sign-in" element={<Guard><SignInMethodScreen /></Guard>} />
            <Route path="/server/api-keys" element={<Guard><ApiKeysScreen /></Guard>} />
            {/* Actual's own settings pages: every setting in them has a home in Settings or More. */}
            <Route path="/settings" element={<Navigate to="/preferences" replace />} />
            <Route path="/settings/general" element={<Navigate to="/preferences" replace />} />
            <Route path="/settings/advanced" element={<Navigate to="/preferences/about" replace />} />
            <Route path="/settings/experimental" element={<Navigate to="/preferences/early" replace />} />
            <Route path="/preferences/assistant" element={<Guard><AssistantSettingsScreen /></Guard>} />
            <Route path="/preferences/assistant/model" element={<Guard><ModelPickerScreen /></Guard>} />
            <Route path="/assistant/review" element={<Guard><ReviewScreen /></Guard>} />
            <Route path="/*" element={<Guard><ActualRoutes slot={<MobilePageHeaderSlot />} /></Guard>} />
          </Routes>
          </div>
        </div>
        {!hideTabs && <TabBar />}
        <AskSheet />
      </MobilePageHeaderProvider>
    </ScrollProvider>
    </AssistantProvider>
    </ChangesProvider>
  );
}
