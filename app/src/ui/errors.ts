// Shows a failed change as an error card, so nothing fails without a word.
import { useCallback } from 'react';

import { addNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch } from '@actual-app/web/src/redux';

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && 'message' in e && typeof e.message === 'string') return e.message;
  return '';
}

/** `showError(message, error)`: an error card with the message, and the
 *  error's own text underneath. */
export function useShowError() {
  const dispatch = useDispatch();
  return useCallback(
    (message: string, e?: unknown) => {
      if (e !== undefined) console.error(e);
      const pre = errorText(e);
      dispatch(addNotification({ notification: { type: 'error', message, pre: pre || undefined } }));
    },
    [dispatch],
  );
}
