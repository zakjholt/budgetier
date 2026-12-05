import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createElement } from 'react';
import { api, type Txn } from './api';
import { money } from './format';
import type { JarInfo } from './jars';
import { useToast } from '../components/Toast';

/** Files a purchase in a jar, with an Undo toast that puts back what was there before. */
export function useCategorize() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['transactions'] });
    void qc.invalidateQueries({ queryKey: ['month'] });
  };
  const undo = useMutation({
    mutationFn: ({ id, categoryId }: { id: string; categoryId: string | null }) => api.patch(`/api/transactions/${id}`, { categoryId }),
    onSettled: refresh,
  });
  return useMutation({
    mutationFn: ({ txn, jar }: { txn: Txn; jar: JarInfo }) => api.patch(`/api/transactions/${txn.id}`, { categoryId: jar.id }),
    onSuccess: (_d, { txn, jar }) => {
      refresh();
      const after = jar.balance == null ? null : jar.balance + txn.amount;
      toast(
        createElement('span', null, 'Saved in ', createElement('strong', null, jar.name), '. ', after == null ? '' : after < 0 ? `${money(-after)} over now.` : `${money(after)} left.`),
        () => undo.mutate({ id: txn.id, categoryId: txn.categoryId }),
      );
    },
    onError: (err) => toast(`Couldn’t save: ${(err as Error).message}`),
  });
}
