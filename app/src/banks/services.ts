// Talking to the bank services through your Actual server: which are set up,
// listing the accounts a service can see, the GoCardless sign-in, and linking.
// Actual's own handlers do the work (the phone never holds bank keys); these
// wrap them so the Banks screens can stay Budgetier's own.
import { useCallback } from 'react';

import { send } from '@actual-app/core/platform/client/connection';
import * as Platform from '@actual-app/core/shared/platform';
import type { GoCardlessToken } from '@actual-app/core/types/models';

import {
  useLinkAccountAkahuMutation,
  useLinkAccountMutation,
  useLinkAccountPluggyAiMutation,
  useLinkAccountSimpleFinMutation,
} from '@actual-app/web/src/accounts/mutations';
import { useBuiltInBankSyncProviders } from '@actual-app/web/src/components/banksync/useBuiltInBankSyncProviders';
import { authorizeBank as authorizeEnableBanking } from '@actual-app/web/src/enablebanking';
import { pushModal } from '@actual-app/web/src/modals/modalsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { openPage } from '../platform/bankBrowser';

import type { BankAccount, BankService } from './banks';

/** Services that list their accounts straight away; the others need a sign-in at the bank first. */
export const LISTED: BankService[] = ['simpleFin', 'pluggyai', 'akahu'];

export function useBankServices() {
  const { providers, syncServerStatus, permissionWarning } = useBuiltInBankSyncProviders();
  const ready = providers.filter(p => p.isConfigured);
  return { providers, ready, serverStatus: syncServerStatus, permissionWarning };
}

export type ListResult = { accounts: BankAccount[] } | { error: string; needsSetup?: boolean };

type Raw = Record<string, unknown> & { error_code?: string; reason?: string; error?: string; accounts?: unknown[] };

function failure(r: Raw): ListResult | null {
  if (r.error_code === 'INVALID_ACCESS_TOKEN') return { error: 'The SimpleFIN connection on your server needs a new setup token.', needsSetup: true };
  if (r.error_code) return { error: String(r.reason || r.error_code) };
  if (r.error) return { error: String(r.reason || r.error) };
  return null;
}

/** The accounts a listed service can see right now. */
export async function listBankAccounts(service: BankService): Promise<ListResult> {
  try {
    if (service === 'simpleFin') {
      const r = (await send('simplefin-accounts')) as Raw;
      const f = failure(r);
      if (f) return f;
      type A = { id: string; name: string; balance: number; org: { name: string; domain: string; id: string } };
      return {
        accounts: ((r.accounts ?? []) as A[]).map(a => ({
          account_id: a.id,
          name: a.name,
          institution: a.org.name,
          orgDomain: a.org.domain,
          orgId: a.org.id,
          balance: a.balance,
        })),
      };
    }
    if (service === 'pluggyai') {
      const r = (await send('pluggyai-accounts')) as Raw;
      const f = failure(r);
      if (f) return f;
      type A = { id: string; name: string; type: string; taxNumber: string; owner: string; balance: number; bankData: { automaticallyInvestedBalance: number; closingBalance: number } };
      return {
        accounts: ((r.accounts ?? []) as A[]).map(a => ({
          account_id: a.id,
          name: `${a.name.trim()} - ${a.type === 'BANK' ? a.taxNumber : a.owner}`,
          institution: a.name,
          orgDomain: null,
          orgId: a.id,
          balance: a.type === 'BANK' ? a.bankData.automaticallyInvestedBalance + a.bankData.closingBalance : a.balance,
        })),
      };
    }
    if (service === 'akahu') {
      const r = (await send('akahu-accounts')) as Raw;
      const f = failure(r);
      if (f) return f;
      type A = { _id: string; name: string; connection: { name: string; _id: string }; balance: { current: number } };
      return {
        accounts: ((r.accounts ?? []) as A[]).map(a => ({
          account_id: a._id,
          name: a.name,
          institution: a.connection.name,
          orgDomain: a.connection.name,
          orgId: a.connection._id,
          balance: a.balance.current,
        })),
      };
    }
    return { error: 'This service needs a sign-in at your bank first.' };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * GoCardless: Actual's bank picker, then the bank's own sign-in in the
 * browser while the app waits for the server to hear back. The accounts come
 * to `onAccounts` instead of Actual's matcher.
 */
export function useGoCardlessSignIn() {
  const dispatch = useDispatch();
  return useCallback(
    (onAccounts: (token: GoCardlessToken) => void) => {
      dispatch(
        pushModal({
          modal: {
            name: 'gocardless-external-msg',
            options: {
              onMoveExternal: async ({ institutionId }) => {
                const resp = await send('gocardless-create-web-token', {
                  institutionId,
                  accessValidForDays: 90,
                  returnToApp: Platform.isNativeMobileApp,
                });
                if ('error' in resp) return resp;
                if ('error_code' in resp) return { error: 'unknown', message: resp.error_type };
                void openPage(resp.link);
                return send('gocardless-poll-web-token', { requisitionId: resp.requisitionId });
              },
              onSuccess: async data => onAccounts(data),
            },
          },
        }),
      );
    },
    [dispatch],
  );
}

/** Enable Banking keeps Actual's own flow and matcher for now. */
export function useEnableBankingSignIn() {
  const dispatch = useDispatch();
  return useCallback((upgradingAccountId?: string) => authorizeEnableBanking(dispatch, upgradingAccountId), [dispatch]);
}

export type LinkRequest = {
  service: BankService;
  bank: BankAccount;
  requisitionId?: string;
  upgradingId?: string;
  offBudget: boolean;
  startingDate?: string;
};

/** Links bank accounts one after another, so a failure stops the rest and says which. */
export function useLinkBankAccounts() {
  const simpleFin = useLinkAccountSimpleFinMutation();
  const goCardless = useLinkAccountMutation();
  const pluggy = useLinkAccountPluggyAiMutation();
  const akahu = useLinkAccountAkahuMutation();
  return useCallback(
    async (requests: LinkRequest[]) => {
      for (const r of requests) {
        const base = { upgradingId: r.upgradingId, offBudget: r.offBudget, startingDate: r.startingDate };
        const bank = r.bank as never;
        if (r.service === 'simpleFin') await simpleFin.mutateAsync({ ...base, externalAccount: bank });
        else if (r.service === 'pluggyai') await pluggy.mutateAsync({ ...base, externalAccount: bank });
        else if (r.service === 'akahu') await akahu.mutateAsync({ ...base, externalAccount: bank });
        else if (r.service === 'goCardless' && r.requisitionId) await goCardless.mutateAsync({ ...base, requisitionId: r.requisitionId, account: bank });
        else throw new Error(`Can't link ${r.bank.name} here.`);
      }
    },
    [akahu, goCardless, pluggy, simpleFin],
  );
}
