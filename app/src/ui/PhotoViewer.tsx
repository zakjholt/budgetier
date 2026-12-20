// A photo over the whole screen, to read the small print: pinch or double
// tap to zoom, drag to move around, and on a computer the mouse wheel zooms.
// The close button (or Escape) returns to where it was opened.
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from './kit';
import { distance, FIT, middle, panBy, toggleZoom, zoomTo } from './zoom';
import type { Point, View } from './zoom';

type Gesture =
  | { kind: 'pan'; last: Point }
  | { kind: 'pinch'; startDistance: number; startScale: number; startView: View; last: Point }
  | null;

export function PhotoViewer({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const { t } = useTranslation();
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(FIT);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture>(null);
  const lastTap = useRef<{ at: number; point: Point } | null>(null);
  const down = useRef<{ point: Point; at: number; moved: boolean } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const size = () => {
    const box = stage.current?.getBoundingClientRect();
    return { width: box?.width ?? 0, height: box?.height ?? 0 };
  };
  const local = (e: { clientX: number; clientY: number }): Point => {
    const box = stage.current?.getBoundingClientRect();
    return { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) };
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    stage.current?.setPointerCapture?.(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 1) {
      gesture.current = { kind: 'pan', last: p };
      down.current = { point: p, at: e.timeStamp, moved: false };
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', startDistance: distance(a, b) || 1, startScale: view.scale, startView: view, last: middle(a, b) };
      down.current = null;
    }
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (down.current && distance(down.current.point, p) > 10) down.current.moved = true;
    if (g?.kind === 'pan') {
      const dx = p.x - g.last.x;
      const dy = p.y - g.last.y;
      g.last = p;
      setView(v => panBy(v, dx, dy, size()));
    } else if (g?.kind === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const mid = middle(a, b);
      const scale = g.startScale * (distance(a, b) / g.startDistance);
      // Zoom about the fingers, and follow them as they move together.
      setView(v => panBy(zoomTo(v, scale, mid, size()), mid.x - g.last.x, mid.y - g.last.y, size()));
      g.last = mid;
    }
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    const tap = down.current;
    if (pointers.current.size === 0) {
      gesture.current = null;
      down.current = null;
      // Two quick taps in one spot (touch; a mouse gets dblclick).
      if (tap && !tap.moved && e.pointerType !== 'mouse') {
        const previous = lastTap.current;
        if (previous && tap.at - previous.at < 320 && distance(previous.point, tap.point) < 30) {
          lastTap.current = null;
          setView(v => toggleZoom(v, tap.point, size()));
        } else lastTap.current = { at: tap.at, point: tap.point };
      }
    } else if (pointers.current.size === 1) {
      // One finger left after a pinch carries on moving the photo.
      gesture.current = { kind: 'pan', last: [...pointers.current.values()][0] };
    }
  };

  const onWheel = (e: ReactWheelEvent) => {
    const p = local(e);
    setView(v => zoomTo(v, v.scale * Math.exp(-e.deltaY / 300), p, size()));
  };

  const zoomed = view.scale > 1.01;
  return (
    <div className="s-viewer" role="dialog" aria-modal="true" aria-label={title} data-testid="photo-viewer">
      <div className="s-viewer-bar">
        <span className="s-viewer-title">{title}</span>
        <IconButton icon="x" label={t('Close')} onClick={onClose} />
      </div>
      <div
        ref={stage}
        className="s-viewer-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={e => {
          const p = local(e);
          setView(v => toggleZoom(v, p, size()));
        }}
        onWheel={onWheel}
        data-testid="photo-viewer-stage"
      >
        <img
          src={url}
          alt={t('Receipt photo')}
          draggable={false}
          className="s-viewer-photo"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          data-testid="photo-viewer-photo"
        />
      </div>
      <div className="s-viewer-hint">
        {zoomed ? t('Drag to move around. Double-tap to zoom out.') : t('Pinch or double-tap to zoom in.')}
      </div>
    </div>
  );
}
