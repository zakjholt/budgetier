// The More tab holds your budget's own records and what's connected to it:
// bills, rules, payees and tags; receipts (scanned and from Gmail), bank sync, home values and
// the assistant; which budget is open and which server you're on. Choices you
// set once live in Settings. Each thing has one home: things that already live
// where you use them (sync, undo, reordering) are not repeated here. Rows show
// a count when something needs you.
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { closeBudget } from '@actual-app/web/src/budgetfiles/budgetfilesSlice';
import { useLoginMethod, useMultiuserEnabled, useServerURL, useServerVersion } from '@actual-app/web/src/components/ServerContext';
import { useMetadataPref } from '@actual-app/web/src/hooks/useMetadataPref';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';
import { signOut } from '@actual-app/web/src/users/usersSlice';

import { isActualServer } from '../../storage/router';
import { useConnected } from '../../assistant/AskSheet';
import { useDeviceState } from '../../receipts/useOpenReceipts';
import { Header, ListRow, Screen, Section } from '../../ui/kit';
import { useNextBill } from '../bills/BillsScreen';

import { useNeedsYou } from './needsYou';

function Count({ children, testId }: { children: string; testId?: string }) {
  return (
    <span className="s-count" data-testid={testId}>
      {children}
    </span>
  );
}

export function MoreScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const [budgetName] = useMetadataPref('budgetName');
  const [cloudFileId] = useMetadataPref('cloudFileId');
  const serverURL = useServerURL();
  const serverVersion = useServerVersion();
  const multiuser = useMultiuserEnabled();
  const loginMethod = useLoginMethod();
  const user = useSelector(state => state.user.data);
  const needs = useNeedsYou();
  const gmail = useDeviceState();
  const assistant = useConnected();
  const nextBill = useNextBill();

  return (
    <Screen testId="more" header={<Header title={t('More')} />}>
      <Section title={t('Money in and out')}>
        <ListRow
          icon="calendar"
          title={t('Bills')}
          subtitle={nextBill ?? t('What’s coming up, and repeating charges')}
          right={needs.bills > 0 ? <Count testId="bills-count">{needs.bills === 1 ? t('1 late') : t('{{count}} late', { count: needs.bills })}</Count> : undefined}
          onClick={() => navigate('/bills')}
          chevron
          testId="nav-bills"
        />
        <ListRow icon="rules" title={t('Rules')} subtitle={t('Where charges go on their own')} onClick={() => navigate('/rules')} chevron testId="nav-rules" />
        <ListRow icon="payee" title={t('Payees')} onClick={() => navigate('/payees')} chevron testId="nav-payees" />
        <ListRow icon="tag" title={t('Tags')} subtitle={t('Labels you add to transactions')} onClick={() => navigate('/tags')} chevron testId="nav-tags" />
      </Section>

      <Section title={t('Connections')}>
        <ListRow
          icon="receipt"
          title={t('Receipts')}
          subtitle={gmail.connected ? t('Scanned, and from {{email}}', { email: gmail.email ?? t('Gmail') }) : t('Scan paper receipts, or match order emails')}
          right={needs.receipts > 0 ? <Count testId="receipts-count">{t('{{count}} to match', { count: needs.receipts })}</Count> : undefined}
          onClick={() => navigate('/receipts')}
          chevron
          testId="nav-receipts"
        />
        <ListRow
          icon="bank"
          title={t('Banks')}
          subtitle={needs.linked === 0 ? t('Link a bank account') : needs.linked === 1 ? t('1 account linked') : t('{{count}} accounts linked', { count: needs.linked })}
          right={needs.banks > 0 ? <Count testId="banks-count">{needs.banks === 1 ? t('1 needs you') : t('{{count}} need you', { count: needs.banks })}</Count> : undefined}
          onClick={() => navigate('/banks')}
          chevron
          testId="nav-bank"
        />
        <ListRow
          icon="home"
          title={t('Home values')}
          subtitle={t('Keep your home’s account at its estimated value')}
          right={needs.homes > 0 ? <Count testId="homes-count">{needs.homes === 1 ? t('1 needs you') : t('{{count}} need you', { count: needs.homes })}</Count> : undefined}
          onClick={() => navigate('/home-values')}
          chevron
          testId="nav-home-values"
        />
        <ListRow
          icon="ask"
          title={t('Assistant')}
          subtitle={assistant ? t('Connected to OpenRouter') : t('Ask about your budget with your OpenRouter account')}
          onClick={() => navigate('/preferences/assistant')}
          chevron
          testId="nav-assistant"
        />
      </Section>

      <Section title={t('This budget')}>
        <ListRow
          icon="file"
          title={budgetName || t('Budget')}
          subtitle={cloudFileId ? t('Synced with your server') : t('On this device only')}
          right={<span className="t-dim s-label">{t('Switch')}</span>}
          onClick={() => void dispatch(closeBudget())}
          testId="switch-budget"
        />
        <ListRow icon="history" title={t('Recent changes')} subtitle={t('Bulk changes, what each changed, and undo')} onClick={() => navigate('/changes')} chevron testId="nav-changes" />
        <ListRow icon="settings" title={t('Settings')} subtitle={t('Looks, app lock, number format, budget type and backups')} onClick={() => navigate('/preferences')} chevron testId="nav-settings" />
      </Section>

      {isActualServer(serverURL) && (
        <Section title={t('Your server')}>
          <ListRow
            icon="server"
            title={serverURL.replace(/^https?:\/\//, '')}
            subtitle={[user?.displayName, serverVersion ? t('Actual server {{version}}', { version: serverVersion }) : null].filter(Boolean).join(' · ') || undefined}
          />
          <ListRow
            icon="user"
            title={t('Sign-in method')}
            right={<span className="t-dim s-label">{loginMethod === 'openid' ? t('OpenID') : t('Password')}</span>}
            onClick={() => navigate('/server/sign-in')}
            chevron
            testId="nav-sign-in-method"
          />
          {cloudFileId && (
            <ListRow icon="key" title={t('API keys')} subtitle={t('Keys for scripts that use this budget')} onClick={() => navigate('/server/api-keys')} chevron testId="nav-api-keys" />
          )}
          {multiuser && (
            <>
              <ListRow icon="key" title={t('Who can open this budget')} onClick={() => navigate('/user-access')} chevron testId="nav-user-access" />
              <ListRow icon="user" title={t('Users on this server')} onClick={() => navigate('/user-directory')} chevron testId="nav-users" />
            </>
          )}
          <ListRow icon="logout" title={t('Sign out')} danger onClick={() => void dispatch(signOut())} testId="sign-out" />
        </Section>
      )}
      <p className="s-hint" style={{ padding: '12px 16px 24px' }}>
        {t('Budgetier for Actual Budget. Your data stays in your budget file and on your own server.')}
      </p>
    </Screen>
  );
}
