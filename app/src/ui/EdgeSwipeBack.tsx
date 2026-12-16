// Swipe in from the left edge to go back a screen, as on iPhone. It presses
// the screen's own back button, so every screen goes back the way its button
// does (a goal editor steps back through its own steps, for example). Android
// phones have the system's back gesture, so the Android app leaves it out.
import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';

import { haptic } from './haptics';
import { Icon } from './icons';

/** How close to the edge a swipe has to start, in pixels. */
export const EDGE = 24;
/** How far it has to travel to go back. */
export const DISTANCE = 72;

const OPEN_OVERLAY = '[role="dialog"], [aria-modal="true"], .s-sheet-backdrop';

/** The back button of the screen on show, unless a sheet or dialog covers it. */
export function backButton(root: ParentNode = document): HTMLButtonElement | null {
  if (root.querySelector(OPEN_OVERLAY)) return null;
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.s-motion .s-header .s-back'));
  return buttons.at(-1) ?? null;
}

export function EdgeSwipeBack({ enabled = Capacitor.getPlatform() !== 'android' }: { enabled?: boolean }) {
  const hint = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!enabled) return;
    let start: { x: number; y: number } | null = null;
    let target: HTMLButtonElement | null = null;
    let screen: HTMLElement | null = null;
    let dx = 0;
    let crossed = false;
    let tracking = false;

    const show = (distance: number, animate: boolean) => {
      const el = hint.current;
      const progress = Math.min(1, distance / DISTANCE);
      if (el) {
        el.style.transition = animate ? 'transform .2s ease, opacity .2s ease' : 'none';
        el.style.opacity = String(progress);
        el.style.transform = `translate(${Math.min(distance, DISTANCE) * 0.6 - 40}px, -50%) scale(${0.7 + 0.3 * progress})`;
        el.classList.toggle('s-edge-back-ready', progress >= 1);
      }
      if (screen) {
        screen.style.transition = animate ? 'transform .2s ease' : 'none';
        screen.style.transform = distance ? `translateX(${Math.min(distance, DISTANCE * 1.5) * 0.3}px)` : '';
      }
    };

    const reset = (animate: boolean) => {
      show(0, animate);
      start = null;
      target = null;
      screen = null;
      dx = 0;
      crossed = false;
      tracking = false;
    };

    const down = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX > EDGE) return;
      target = backButton();
      if (!target) return;
      screen = target.closest('.s-motion');
      start = { x: t.clientX, y: t.clientY };
    };

    const move = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      const x = t.clientX - start.x;
      const y = t.clientY - start.y;
      if (!tracking) {
        // A swipe that starts out more up and down than sideways is a scroll.
        if (Math.abs(y) > 10 && Math.abs(y) > x) return reset(false);
        if (x < 8) return;
        tracking = true;
      }
      if (e.cancelable) e.preventDefault();
      dx = Math.max(0, x);
      if (!crossed && dx >= DISTANCE) {
        crossed = true;
        haptic('tick');
      } else if (crossed && dx < DISTANCE) crossed = false;
      show(dx, false);
    };

    const up = () => {
      if (!start) return;
      const go = tracking && dx >= DISTANCE ? target : null;
      reset(true);
      go?.click();
    };

    document.addEventListener('touchstart', down, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', up, { passive: true });
    const cancel = () => reset(true);
    document.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      document.removeEventListener('touchstart', down);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', up);
      document.removeEventListener('touchcancel', cancel);
      reset(false);
    };
  }, [enabled]);

  if (!enabled) return null;
  return (
    <div ref={hint} className="s-edge-back" aria-hidden="true" data-testid="edge-back">
      <Icon name="chevronLeft" size={20} />
    </div>
  );
}
