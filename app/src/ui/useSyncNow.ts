// The same sync as More → Sync, for pull-to-refresh.
import { useCallback } from 'react';

import { sync } from '@actual-app/web/src/app/appSlice';
import { useDispatch } from '@actual-app/web/src/redux';

export function useSyncNow() {
  const dispatch = useDispatch();
  return useCallback(() => dispatch(sync()) as unknown as Promise<unknown>, [dispatch]);
}
