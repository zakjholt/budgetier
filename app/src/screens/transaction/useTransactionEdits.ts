import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { send } from '@actual-app/core/platform/client/connection';
import { updateTransaction } from '@actual-app/core/shared/transactions';
import { getChangedValues } from '@actual-app/core/shared/util';
import type { TransactionEntity } from '@actual-app/core/types/models';
import {
  propagateRuleChangeToSubtransactions,
  transactionForRulesFromList,
} from '@actual-app/web/src/components/transactions/applyRulesToTransaction';
import {
  getClearedFieldNames,
  shouldApplyRuleChange,
  trackClearedField,
} from '@actual-app/web/src/components/transactions/table/utils';

export const isTemporary = (t: TransactionEntity) => t.id.indexOf('temp') === 0;
// The transaction and its split lines while they are edited. A change runs
// Actual's rules on a new transaction, the way desktop Actual does, unless
// the person cleared that field by hand.
export function useTransactionEdits() {
  const [transactions, setTransactions] = useState<TransactionEntity[]>([]);
  const [fetched, setFetched] = useState<TransactionEntity[]>([]);
  const listRef = useRef(transactions);
  useLayoutEffect(() => {
    listRef.current = transactions;
  }, [transactions]);
  const clearedFields = useRef(new Map<string, Set<string>>());
  const [ruleApplied, setRuleApplied] = useState(false);

  // Apply a field change, running rules on new transactions like desktop.
  const onUpdate = useCallback(async (changed: TransactionEntity, field: keyof TransactionEntity) => {
    const next = { ...changed };
    const fields = new Set<keyof TransactionEntity>([field]);
    if (isTemporary(next)) {
      trackClearedField(clearedFields.current, next, field);
      const clearedOnRow = getClearedFieldNames(clearedFields.current, next.id);
      const forRules = transactionForRulesFromList(listRef.current, next);
      const afterRules = (await send('rules-run', { transaction: forRules })) as TransactionEntity;
      const diff = getChangedValues(forRules, afterRules) as Partial<TransactionEntity> | null;
      if (diff) {
        let applied = false;
        for (const key of Object.keys(diff) as Array<keyof TransactionEntity>) {
          // rules-run also hands back the engine's own lookups (_account,
          // _account_name, ...). They aren't fields, so they don't count as a
          // rule filling anything in.
          if (key === 'subtransactions' || key.startsWith('_')) continue;
          // Empty and missing are the same (null, undefined, ''): no change.
          const was = Reflect.get(forRules, key);
          const now = diff[key];
          if ((was ?? '') === (now ?? '') || JSON.stringify(was ?? null) === JSON.stringify(now ?? null)) continue;
          if (
            !clearedOnRow.includes(key) &&
            (field === 'payee' || shouldApplyRuleChange(key, Reflect.get(forRules, key), diff[key]))
          ) {
            (next as Record<string, unknown>)[key] = diff[key];
            fields.add(key);
            applied = true;
          }
        }
        const subs = propagateRuleChangeToSubtransactions(
          { ...forRules, ...next },
          diff.subtransactions,
          field,
          clearedFields.current,
        );
        if (subs) {
          next.subtransactions = subs;
          fields.add('subtransactions');
          applied = true;
        } else if (
          diff.subtransactions &&
          (field === 'payee' || shouldApplyRuleChange('subtransactions', forRules.subtransactions, diff.subtransactions))
        ) {
          next.subtransactions = diff.subtransactions;
          fields.add('subtransactions');
          applied = true;
        }
        if (applied) setRuleApplied(true);
      }
    }
    setTransactions(prev => {
      const latest = prev.find(x => x.id === next.id);
      if (!latest) return prev;
      const merged = { ...latest };
      for (const f of fields) (merged as Record<string, unknown>)[f] = next[f];
      if (!merged.subtransactions && (merged.is_parent || latest.is_parent)) {
        merged.subtransactions = prev.filter(x => x.is_child && x.parent_id === merged.id);
        merged.is_parent = true;
      }
      return updateTransaction(prev, merged).data;
    });
  }, []);

  return { transactions, setTransactions, fetched, setFetched, ruleApplied, onUpdate };
}
