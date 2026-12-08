import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { currentMonth } from './format';
import { useToast } from '../components/Toast';

export type Target =
  | { kind: 'monthly'; amount: number }
  | { kind: 'upto'; amount: number }
  | { kind: 'by'; amount: number; month: string };
export type TargetInfo = { kind: 'none' } | Target | { kind: 'custom'; lines: string[] };

export type AdminJar = {
  id: string;
  name: string;
  groupId: string;
  hidden: boolean;
  target: TargetInfo;
  targetText: string;
  targetEditable: boolean;
  budgeted: number;
  spent: number;
  balance: number;
  targetThisMonth: number | null;
};
export type AdminGroup = { id: string; name: string; hidden: boolean; jars: AdminJar[] };

export type SuggestionView = {
  id: string;
  kind: string;
  payload: Record<string, unknown> & { target?: Target | null; transactionId?: string; categoryId?: string; payeeName?: string; amount?: number; date?: string };
  reason: string;
  summary: string;
  status: 'open' | 'accepted' | 'dismissed' | 'failed';
  createdAt: string;
  batchId: string | null;
  batchReason: string | null;
  jarName?: string;
  currentTarget?: string;
  proposedTarget?: string;
};

export const useManage = (month = currentMonth(), enabled = true) =>
  useQuery({ queryKey: ['manage', month], queryFn: () => api.get<AdminGroup[]>(`/api/manage?month=${month}`), enabled });

export const useOpenSuggestions = () =>
  useQuery({ queryKey: ['suggestions', 'open'], queryFn: () => api.get<SuggestionView[]>('/api/suggestions?status=open'), refetchInterval: 120_000 });

const ERRORS: Record<string, string> = {
  name_taken: 'That name is already used.',
  move_to_required: 'Choose a jar to move its purchases and money to.',
  custom_template: 'This jar has a custom template in Actual; change it there.',
  target_in_actual: 'This jar’s targets are set in Actual’s budget automations; change it there.',
  already_decided: 'Someone already decided on this.',
};
export const friendlyError = (e: unknown) => ERRORS[(e as Error).message] ?? (e as Error).message;

/** Runs a change to jars or groups, refreshes everything that shows them, and shows a toast. */
export function useAdminChange() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: async ({ run }: { run: () => Promise<unknown>; message: string }) => run(),
    onSuccess: (_d, { message }) => {
      for (const key of ['manage', 'month', 'categories', 'suggestions', 'transactions']) void qc.invalidateQueries({ queryKey: [key] });
      toast(message);
    },
    onError: (e) => toast(`Couldn’t save: ${friendlyError(e)}`),
  });
}
