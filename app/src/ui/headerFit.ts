// Whether the back button in a screen's header has room for its words.
//
// The header is three columns: the back button and any buttons beside it,
// the title, and the actions. Each side column is at least as wide as its
// buttons, so nothing overlaps; the title takes what's left and is cut off
// with an ellipsis. The back button's words ("Budget", "Settings") come
// last: they show only when the whole title still fits and stays where it
// would be without them (centred, unless the actions already push it over).
// Otherwise the back button is just its arrow. The words stay in the page,
// out of the layout, so their width can always be measured.

// A pixel of slack so rounding can't flip the words on and off.
const SLACK = 1;

const width = (el: Element) => el.getBoundingClientRect().width;

// The width a side's buttons take up, gaps included.
function usedWidth(side: Element) {
  const gap = parseFloat(getComputedStyle(side).columnGap) || 0;
  const widths = Array.from(side.children)
    .filter(el => getComputedStyle(el).position !== 'absolute')
    .map(width)
    .filter(w => w > 0);
  return widths.reduce((a, b) => a + b, 0) + Math.max(0, widths.length - 1) * gap;
}

// The title's full width, even while it's cut off.
function titleWidth(center: Element) {
  const title = center.querySelector('.s-title');
  return title ? title.scrollWidth : center.scrollWidth;
}

/**
 * The rule, in widths: `left` is the left side with the words showing,
 * `right` the actions, `title` the whole title and `room` the header's
 * inside width. The words fit when the whole title still fits beside both
 * sides, and the left side is no wider than it would be anyway: half of
 * what the title leaves (the title centred) or, when the actions are wider
 * than that, as wide as the actions.
 */
export function labelFits({ room, left, right, title }: { room: number; left: number; right: number; title: number }) {
  const titleWhole = left + title + right <= room + SLACK;
  const titleStays = left <= Math.max(right, (room - title) / 2) + SLACK;
  return titleWhole && titleStays;
}

/** Returns whether the back button's words fit, or null when it has none. */
export function backLabelFits(header: HTMLElement): boolean | null {
  const back = header.querySelector<HTMLElement>('.s-header-side .s-back');
  const label = back?.querySelector<HTMLElement>('.s-back-label');
  const sides = header.querySelectorAll('.s-header-side');
  const center = header.querySelector('.s-header-center');
  if (!back || !label || sides.length < 2 || !center) return null;

  const style = getComputedStyle(header);
  const room = header.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  const gap = parseFloat(getComputedStyle(back).columnGap) || 0;
  const labelWidth = width(label);
  const shown = header.dataset.back !== 'icon';
  // The left side as it would be with the words showing.
  const left = usedWidth(sides[0]) + (shown ? 0 : labelWidth + gap);
  const right = usedWidth(sides[sides.length - 1]);
  const title = titleWidth(center);

  return labelFits({ room, left, right, title });
}

/** Shows or hides the back button's words to match the room there is. */
export function fitBackLabel(header: HTMLElement) {
  const fits = backLabelFits(header);
  if (fits === false) header.dataset.back = 'icon';
  else delete header.dataset.back;
}
