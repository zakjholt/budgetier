import { actualPaletteCss, actualThemeCss } from './actualTheme';
import { useAppearance } from './appearance';
import { themes } from './themes';

// Colours for Actual's own components, rendered in the same commit as the
// components that read them, and redrawn when the theme or mode changes.
export function SignalThemeStyle() {
  const { theme, mode } = useAppearance();
  return (
    <>
      <style>{actualPaletteCss}</style>
      <style>{actualThemeCss(themes[theme].colors[mode], mode)}</style>
    </>
  );
}
