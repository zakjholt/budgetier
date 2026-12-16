// Dragging over a list taller than the screen in desktop Safari, where
// react-aria scrolls the page itself near its edges. It used to measure the
// pointer from the list's top and the edges from the page's, so the page
// raced to the end as soon as a drag started (scripts/patch-packages.mjs).
import { renderHook } from '@testing-library/react';
import path from 'node:path';

const file = path.resolve(__dirname, '../../node_modules/react-aria/dist/private/dnd/useAutoScroll.mjs');

function rect(top: number, height: number) {
  return { x: 0, y: top, top, left: 0, width: 400, height, right: 400, bottom: top + height, toJSON: () => ({}) } as DOMRect;
}

test('a drag in the middle of the screen over a long list leaves the page where it is', async () => {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  });
  Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' });
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 });
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});

  // The page scrolls; it starts 60px down, under the header, and is 800px tall.
  // The list is 2000px long and its top is scrolled 600px above the screen.
  const page = document.createElement('div');
  page.style.overflowY = 'auto';
  const list = document.createElement('div');
  page.appendChild(list);
  document.body.appendChild(page);
  page.getBoundingClientRect = () => rect(60, 800);
  list.getBoundingClientRect = () => rect(-600, 2000);

  const { useAutoScroll } = (await import(/* @vite-ignore */ file)) as {
    useAutoScroll: (ref: { current: HTMLElement | null }) => { move: (x: number, y: number) => void; stop: () => void };
  };
  const { result } = renderHook(() => useAutoScroll({ current: list }));
  const run = () => {
    for (const cb of frames.splice(0, 5)) cb(0);
  };

  // The pointer is mid-screen (y 500 on screen), 1100px into the list. react-aria
  // gives the pointer from the list's top.
  page.scrollTop = 0;
  result.current.move(200, 500 + 600);
  run();
  expect(frames).toHaveLength(0);
  expect(page.scrollTop).toBe(0);
  result.current.stop();

  // Near the bottom of the page the page does scroll down, a little.
  result.current.move(200, 850 + 600);
  expect(frames.length).toBeGreaterThan(0);
  result.current.stop();
});
