// What under More is waiting on you: receipts that couldn't be matched on
// their own, and linked banks whose sync stopped. More shows these as counts
// on their rows, and the More tab shows a dot while either is above zero.
import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';

import { useOpenReceipts } from '../../receipts/useOpenReceipts';

export function useNeedsYou() {
  const open = useOpenReceipts();
  const { data: accounts = [] } = useAccounts();
  const linked = accounts.filter(a => a.bank && !a.closed);
  const receipts = open?.length ?? 0;
  const banks = linked.filter(a => isAccountFailedSync(a)).length;
  return { receipts, banks, linked: linked.length, any: receipts + banks > 0 };
}
