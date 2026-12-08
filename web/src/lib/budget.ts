import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { useToast } from '../components/Toast';

export type BudgetChange = { categoryId: string; add: number };

const ERRORS: Record<string, string> = {
  not_enough_waiting: 'There isn’t that much money waiting for a jar.',
  no_such_month: 'That month isn’t in the budget yet.',
};

/** Adds, takes out or moves money between jars for a month, with an Undo toast. */
export function useBudgetChange(month: string) {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['month'] });
    void qc.invalidateQueries({ queryKey: ['jar-txns'] });
    void qc.invalidateQueries({ queryKey: ['manage'] });
  };
  const undo = useMutation({
    mutationFn: (changes: BudgetChange[]) =>
      api.post<{ ok: true; toBudget: number }>(`/api/months/${month}/budget`, { changes }),
    onSuccess: () => {
      refresh();
      toast('Undid budget change.');
    },
    onError: (err) => toast(`Couldn’t undo: ${ERRORS[(err as Error).message] ?? (err as Error).message}`),
  });
  return useMutation({
    mutationFn: ({ changes }: { changes: BudgetChange[]; message: string }) =>
      api.post<{ ok: true; toBudget: number }>(`/api/months/${month}/budget`, { changes }),
    onSuccess: (_d, { changes, message }) => {
      refresh();
      const reverse = changes.map((c) => ({ categoryId: c.categoryId, add: -c.add })).filter((c) => c.add !== 0);
      toast(message, reverse.length > 0 ? () => undo.mutate(reverse) : undefined);
    },
    onError: (err) => toast(`Couldn’t save: ${ERRORS[(err as Error).message] ?? (err as Error).message}`),
  });
}

/** Text a person can type ("12.50", "$1,200") -> cents; anything else -> 0. */
export function parseCents(value: string): number {
  const n = Math.round(parseFloat(value.replace(/[^0-9.]/g, '')) * 100);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
