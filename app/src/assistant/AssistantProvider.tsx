// Holds the assistant's conversation and its suggestions while the budget is
// open, so the Ask sheet can be opened from any screen and the Review screen
// can apply what it suggested. Also finishes an OpenRouter sign-in when the
// browser sends the app back.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

import { send } from '@actual-app/core/platform/client/connection';

import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';
import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

import { useChanges } from '../changes/ChangesProvider';
import type { JournalEntry } from '../changes/journal';
import { useShowError } from '../ui/errors';

import { runTurn, type ChatMessage } from './agent';
import { applyProposals, undoExtra, undoReceipts, type Applied } from './apply';
import { codeFromReturn, finishSignIn, NATIVE_CALLBACK, takeReturnedUrl } from './openrouter';
import { getSettings } from './settings';
import type { BudgetType, Proposal, ScreenContext, ToolContext } from './tools';
import { skillById } from './skills';

export type ChatItem = { id: number; role: 'user' | 'assistant'; text: string; activities?: string[]; error?: boolean; costUsd?: number };

type AssistantState = {
  open: boolean;
  screen: ScreenContext;
  items: ChatItem[];
  busy: boolean;
  activity: string | null;
  proposals: Proposal[];
  costUsd: number;
  openAsk(screen: ScreenContext): void;
  closeAsk(): void;
  /** Asks a question; with a skill id, the skill's steps go along with it. */
  ask(question: string, skillId?: string): Promise<void>;
  budgetType: BudgetType;
  stop(): void;
  newChat(): void;
  dismiss(ids: string[]): void;
  apply(ids: string[]): Promise<number>;
};

const Context = createContext<AssistantState | null>(null);

export function useAssistant() {
  return useContext(Context);
}

const screenKey = (s: ScreenContext) => JSON.stringify(s);

export function AssistantProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const changes = useChanges();
  const showError = useShowError();
  const navigate = useNavigate();
  const [budgetTypePref] = useSyncedPref('budgetType');
  const budgetType: BudgetType = budgetTypePref === 'tracking' ? 'tracking' : 'envelope';

  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState<ScreenContext>({ kind: 'general' });
  const [items, setItems] = useState<ChatItem[]>([]);
  const [history, setHistory] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [costUsd, setCostUsd] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const nextId = useRef(1);

  const newChat = useCallback(() => {
    abort.current?.abort();
    setItems([]);
    setHistory([]);
    setCostUsd(0);
    setBusy(false);
    setActivity(null);
  }, []);

  const openAsk = useCallback(
    (next: ScreenContext) => {
      // A question about another screen starts a new conversation; coming
      // back to the same screen carries on. Suggestions wait either way.
      if (screenKey(next) !== screenKey(screen)) newChat();
      setScreen(next);
      setOpen(true);
    },
    [newChat, screen],
  );

  const ask = useCallback(
    async (question: string, skillId?: string) => {
      const text = question.trim();
      if (!text || busy) return;
      const controller = new AbortController();
      abort.current = controller;
      setBusy(true);
      setItems(list => [...list, { id: nextId.current++, role: 'user', text }]);
      const ctx: ToolContext = {
        budgetType,
        sendNotes: getSettings().sendNotes,
        proposals: [],
        // A stopped or abandoned chat adds nothing to Review.
        addProposal: p => {
          if (!controller.signal.aborted) setProposals(list => [...list, p]);
        },
      };
      try {
        const result = await runTurn({
          history,
          question: text,
          screen,
          settings: getSettings(),
          ctx,
          skill: skillId ? skillById(skillId) : undefined,
          onActivity: label => setActivity(label),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setHistory(h => [...h, ...result.messages]);
        setCostUsd(c => c + result.costUsd);
        setItems(list => [
          ...list,
          {
            id: nextId.current++,
            role: 'assistant',
            text: result.text || t('Done.'),
            activities: result.activities,
            error: result.stopped === 'error' || result.stopped === 'limit',
            costUsd: result.costUsd,
          },
        ]);
      } finally {
        if (abort.current === controller) {
          setBusy(false);
          setActivity(null);
        }
      }
    },
    [budgetType, busy, history, screen, t],
  );

  const stop = useCallback(() => {
    abort.current?.abort();
    setBusy(false);
    setActivity(null);
  }, []);

  const dismiss = useCallback((ids: string[]) => {
    setProposals(list => list.filter(p => !ids.includes(p.id)));
  }, []);

  const notify = useCallback(
    (message: string, button?: { title: string; action: () => void | Promise<void> }) =>
      dispatch(addNotification({ notification: { type: 'message', timeout: 10000, message, ...(button ? { button } : {}) } })),
    [dispatch],
  );

  const apply = useCallback(
    async (ids: string[]) => {
      const chosen = proposals.filter(p => ids.includes(p.id));
      const applied: Applied = await applyProposals(chosen, budgetType);
      setProposals(list => list.filter(p => !ids.includes(p.id)));
      const message = applied.count === 1 ? t('Applied 1 change.') : t('Applied {{count}} changes.', { count: applied.count });
      setItems(list => [...list, { id: nextId.current++, role: 'assistant', text: message }]);

      // Kept in Recent changes, where they can be read back and undone later.
      const entries: JournalEntry[] = [];
      const months = [...new Set(applied.cells.map(c => c.month).filter(Boolean))];
      const budgetEntry = applied.cells.length
        ? changes.recordChange({ label: t('Budget changes from the assistant'), source: 'assistant', month: months.length === 1 ? months[0] : undefined, kind: 'budget', cells: applied.cells })
        : null;
      if (budgetEntry) entries.push(budgetEntry);
      const txEntry = applied.categorized.length
        ? changes.recordChange({
            label: t('Categorized {{count}} transactions with the assistant', { count: applied.categorized.length }),
            source: 'assistant',
            kind: 'transactions',
            tx: {
              kind: 'edit',
              field: 'category',
              rows: applied.categorized.map(c => ({ id: c.id, ...changes.txInfo(c), before: { category: c.category }, after: { category: c.to } })),
            },
          })
        : null;
      if (txEntry) entries.push(txEntry);

      notify(message, {
        title: t('Undo'),
        action: async () => {
          try {
            const outcomes = [];
            for (const entry of entries) outcomes.push(await changes.undoEntry(entry));
            await undoExtra(applied.extra);
            for (const id of applied.rules) await send('rule-delete', id);
            await undoReceipts(applied);
            // Something changed since: the Undo sheet is up for it.
            if (outcomes.includes('sheet')) return;
            setItems(list => [...list, { id: nextId.current++, role: 'assistant', text: t('Undid those changes.') }]);
            notify(t('Changes undone.'));
          } catch (e) {
            showError(t('Couldn’t undo all of those changes. Recent changes has them.'), e);
          }
        },
      });
      return applied.count;
    },
    [budgetType, changes, notify, proposals, showError, t],
  );

  // ---- Coming back from OpenRouter's sign-in ----

  const finishing = useRef(false);
  const onReturn = useCallback(
    async (url: string) => {
      const result = codeFromReturn(url);
      if (!result || finishing.current) return;
      if ('error' in result) {
        dispatch(
          addNotification({
            notification: { type: 'error', message: t('OpenRouter didn’t connect: {{reason}}', { reason: result.error }) },
          }),
        );
        navigate('/preferences/assistant');
        return;
      }
      finishing.current = true;
      try {
        await finishSignIn(result.code);
        notify(t('OpenRouter is connected.'));
      } catch (e) {
        dispatch(addNotification({ notification: { type: 'error', message: e instanceof Error ? e.message : String(e) } }));
      } finally {
        finishing.current = false;
        navigate('/preferences/assistant');
      }
    },
    [dispatch, navigate, notify, t],
  );
  const onReturnRef = useRef(onReturn);
  onReturnRef.current = onReturn;

  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      const listener = CapacitorApp.addListener('appUrlOpen', ({ url }) => {
        if (url.startsWith(NATIVE_CALLBACK)) void onReturnRef.current(url);
      });
      // A cold start on Android hands the address over only when asked.
      void CapacitorApp.getLaunchUrl()
        .then(launch => {
          if (launch?.url?.startsWith(NATIVE_CALLBACK)) void onReturnRef.current(launch.url);
        })
        .catch(() => undefined);
      return () => {
        void listener.then(handle => handle.remove());
      };
    }
    // openrouter.ts took the code out of the address when the app loaded.
    const returned = takeReturnedUrl();
    if (returned) void onReturnRef.current(returned);
    return undefined;
  }, []);

  const value = useMemo<AssistantState>(
    () => ({
      open,
      screen,
      items,
      busy,
      activity,
      proposals,
      costUsd,
      openAsk,
      closeAsk: () => setOpen(false),
      ask,
      budgetType,
      stop,
      newChat,
      dismiss,
      apply,
    }),
    [activity, apply, ask, budgetType, busy, costUsd, dismiss, items, newChat, open, openAsk, proposals, screen, stop],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
