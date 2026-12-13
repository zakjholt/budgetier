import { signalActualThemeCss, signalPaletteCss } from './actualTheme';

// Colours for Actual's own components, rendered in the same commit as the
// components that read them.
export function SignalThemeStyle() {
  return (
    <>
      <style>{signalPaletteCss}</style>
      <style>{signalActualThemeCss}</style>
    </>
  );
}
