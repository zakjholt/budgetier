// iPhone Home Screen web apps on iOS 26 and 27 can open with a page that
// stops short of the screen's bottom edge (WebKit bug 313800): the page is
// shorter than the screen by the status bar's height, and nothing can draw in
// the band left below it. The home indicator sits in that band, so the
// bottom safe-area inset is already outside the page; adding it again lifts
// the tab bar (and every bottom bar) a second time.
//
// This marks the page `data-viewport="short"` while that happens, and the
// CSS then drops the bottom inset. Browsers, the phone apps and Home Screen
// web apps that fill the screen are left alone.

export type ViewportSize = {
  standalone: boolean;
  screenWidth: number;
  screenHeight: number;
  innerWidth: number;
  innerHeight: number;
};

// The shortfall is the status bar's height (about 20 to 62 points). A much
// bigger gap is something else, such as the keyboard, so it doesn't count.
const MIN_SHORT = 16;
const MAX_SHORT = 100;

/** How many points of the screen's height the page is missing, or 0. */
export function viewportShortfall(size: ViewportSize): number {
  if (!size.standalone) return 0;
  const landscape = size.innerWidth > size.innerHeight;
  const long = Math.max(size.screenWidth, size.screenHeight);
  const short = Math.min(size.screenWidth, size.screenHeight);
  const screenHeight = landscape ? short : long;
  const gap = Math.round(screenHeight - size.innerHeight);
  return gap >= MIN_SHORT && gap <= MAX_SHORT ? gap : 0;
}

function readSize(win: Window): ViewportSize {
  return {
    // Only iPhone and iPad Safari set navigator.standalone, and only in a
    // Home Screen web app; the phone apps' web view leaves it unset.
    standalone: (win.navigator as Navigator & { standalone?: boolean }).standalone === true,
    screenWidth: win.screen.width,
    screenHeight: win.screen.height,
    innerWidth: win.innerWidth,
    innerHeight: win.innerHeight,
  };
}

/** Marks the page while it's short, and keeps the mark current. */
export function watchShortViewport(win: Window = window): () => void {
  const root = win.document.documentElement;
  const update = () => {
    if (viewportShortfall(readSize(win)) > 0) root.dataset.viewport = 'short';
    else delete root.dataset.viewport;
  };
  update();
  win.addEventListener('resize', update);
  win.addEventListener('orientationchange', update);
  return () => {
    win.removeEventListener('resize', update);
    win.removeEventListener('orientationchange', update);
    delete root.dataset.viewport;
  };
}
