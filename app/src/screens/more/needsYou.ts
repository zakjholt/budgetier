// What under More is waiting on you: bills that are late, receipts that couldn't be matched on
// their own (and scanned ones a few charges could be, or none has come for), linked banks whose sync stopped, and homes whose value needs an
// OK or an update. More shows these as counts on their rows, and the More tab
// shows a dot while any is above zero.
import { useMemo } from 'react';

import { isAccountFailedSync } from '@actual-app/web/src/accounts/syncStatus';
import { useAccounts } from '@actual-app/web/src/hooks/useAccounts';

import { useHomesNeedingYou } from '../../homevalues/useHomes';
import { useLateBills } from '../bills/useBills';
import { useWaitingNeedingYou } from '../../receipts/scan/useInstant';
import { useScansNeedingYou } from '../../receipts/scan/useScans';
import { useOpenReceipts } from '../../receipts/useOpenReceipts';

export function useNeedsYou() {
  const open = useOpenReceipts();
  const { data: accounts = [] } = useAccounts();
  const linked = accounts.filter(a => a.bank && !a.closed);
  const scans = useScansNeedingYou();
  const pending = useWaitingNeedingYou();
  const receipts = (open?.length ?? 0) + scans + pending;
  const banks = linked.filter(a => isAccountFailedSync(a)).length;
  const openAccounts = useMemo(() => new Set(accounts.filter(a => !a.closed).map(a => a.id)), [accounts]);
  const homes = useHomesNeedingYou(openAccounts);
  const bills = useLateBills().length;
  return { bills, receipts, banks, homes, linked: linked.length, any: bills + receipts + banks + homes > 0 };
}
