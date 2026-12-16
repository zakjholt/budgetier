// Small fixes to installed packages, applied by scripts/setup.sh after
// install. Each is checked: setup stops if a package changed shape, so an
// update can't drop a fix without anyone noticing. Running it again is safe.
//
// react-aria (dnd/useAutoScroll): while something is dragged over a list,
// desktop Safari scrolls the page itself, near its top and bottom edges.
// react-aria measures the pointer from the list's top but the edges from
// the scrolling page's, so over a list taller than the screen it scrolled
// the page down to the end the moment a drag started. The fix measures both
// from the page.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'node_modules');
const MARK = '/* budgetier: autoscroll from the page */';
const BOX = 'let box = scrollableRef.current.getBoundingClientRect();';
const FIX = `${BOX} ${MARK} if (ref.current) { let own = ref.current.getBoundingClientRect(); x += own.x - box.x; y += own.y - box.y; }`;

let failed = false;
for (const ext of ['mjs', 'cjs', 'js']) {
  const file = path.join(root, 'react-aria/dist/private/dnd', `useAutoScroll.${ext}`);
  const text = readFileSync(file, 'utf8');
  if (text.includes(MARK)) continue;
  const hits = text.split(BOX).length - 1;
  if (hits !== 1 || !/function [\w$]+\(ref\)/.test(text) || !text.includes('move (x, y)')) {
    console.error(`patch-packages: ${file} no longer looks as expected; check the autoscroll fix.`);
    failed = true;
    continue;
  }
  writeFileSync(file, text.replace(BOX, FIX));
  console.log(`patch-packages: fixed ${path.relative(root, file)}`);
}
if (failed) process.exit(1);
