// Pull down from the top of a screen to sync. The screen's own scroll area
// is watched: once it is at the top, a downward drag shows a spinner that
// grows with the pull, and letting go past the line runs the refresh.
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { haptic } from './haptics';

export const PULL_THRESHOLD = 64;
const MAX_PULL = 96;

export function usePullToRefresh(ref: RefObject<HTMLElement | null>, onRefresh?: () => Promise<unknown>) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const busyRef = useRef(false);
  const enabled = !!onRefresh;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let startY: number | null = null;
    let distance = 0;
    let crossed = false;

    const start = (e: TouchEvent) => {
      startY = el.scrollTop <= 0 && !busyRef.current && e.touches.length === 1 ? e.touches[0].clientY : null;
      distance = 0;
      crossed = false;
    };
    const move = (e: TouchEvent) => {
      if (startY == null) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0 || el.scrollTop > 0) {
        if (distance) {
          distance = 0;
          setPull(0);
          setDragging(false);
        }
        return;
      }
      distance = Math.min(MAX_PULL, dy * 0.5);
      if (!crossed && distance >= PULL_THRESHOLD) {
        crossed = true;
        haptic('tick');
      } else if (crossed && distance < PULL_THRESHOLD) crossed = false;
      setDragging(true);
      setPull(distance);
    };
    const end = async () => {
      if (startY == null) return;
      startY = null;
      setDragging(false);
      if (distance >= PULL_THRESHOLD && refreshRef.current) {
        busyRef.current = true;
        setBusy(true);
        setPull(PULL_THRESHOLD * 0.75);
        try {
          await refreshRef.current();
        } catch {
          // A failed sync shows its own notice.
        } finally {
          busyRef.current = false;
          setBusy(false);
          setPull(0);
        }
      } else setPull(0);
      distance = 0;
    };

    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [ref, enabled]);

  return { pull, busy, dragging, enabled };
}

export function PullIndicator({ pull, busy, dragging }: { pull: number; busy: boolean; dragging: boolean }) {
  const progress = Math.min(1, pull / PULL_THRESHOLD);
  return (
    <div
      className="s-pull"
      style={{ height: pull, transition: dragging ? 'none' : undefined }}
      aria-hidden={!busy}
      role={busy ? 'status' : undefined}
      aria-label={busy ? 'Syncing' : undefined}
      data-testid={busy ? 'pull-syncing' : undefined}
    >
      {(pull > 0 || busy) && (
        <span
          className={busy ? 's-spinner' : 's-pull-ring'}
          style={{ width: 22, height: 22, opacity: busy ? 1 : progress, transform: busy ? undefined : `rotate(${progress * 270}deg)` }}
        />
      )}
    </div>
  );
}
