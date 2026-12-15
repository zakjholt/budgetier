// Actual's own screens and dialogs (menus, rule and schedule editors,
// settings, report editors) read their colours from CSS variables. This file
// builds those variables from Actual's light or dark theme with the current
// Budgetier theme's colours laid over it, so every screen we reuse from
// Actual looks like part of the app.
import { colors } from '#actual-theme-source/colors';
import { generatePaletteCss, generateThemeCss } from '#actual-theme-source/generate';
import { palette } from '#actual-theme-source/palette';

import type { Colors, Mode } from './themes';

type Token = keyof typeof colors;

const raw = (value: string) => ({ all: { raw: value } });

// Base tokens: Actual derives hover, subtle and contrast shades from these.
const baseFor = (c: Colors): Partial<Record<Token, string>> => ({
  accent: c.accent,
  backgroundPage: c.night,
  background: c.panel,
  backgroundRaised: c.panel2,
  backgroundHover: c.hover,
  border: c.rule,
  borderStrong: c.ruleStrong,
  text: c.text,
  textSecondary: c.text2,
  textTertiary: c.dim,
  success: c.volt,
  warning: c.flare,
  error: c.danger,
  info: c.wire,
});

// Tokens that Actual's themes set straight from their own palette.
const directFor = (c: Colors): Partial<Record<Token, string>> => ({
  pageBackgroundTopLeft: c.night,
  pageBackgroundBottomRight: c.night,
  pageBackgroundLineTop: c.volt,
  pageBackgroundLineMid: c.night,
  pageBackgroundLineBottom: c.rule,
  pageTextPositive: c.volt,
  pageTextLink: c.wire,
  pageTextLinkLight: c.wire,
  tableTextItemAdded: c.volt,
  tableRowBackgroundHighlightText: c.text,
  numberPositive: c.volt,
  numberNegative: c.flare,
  numberNeutral: c.dim,
  budgetNumberNegative: c.flare,
  budgetNumberZero: c.dim,
  budgetNumberNeutral: c.text,
  budgetNumberPositive: c.volt,
  templateNumberFunded: c.volt,
  templateNumberUnderFunded: c.flare,
  toBudgetPositive: c.volt,
  toBudgetZero: c.volt,
  toBudgetNegative: c.flare,
  mobileHeaderBackground: c.night,
  mobileHeaderText: c.text,
  mobileHeaderTextSubdued: c.dim,
  mobileHeaderTextHover: c.hover,
  mobilePageBackground: c.night,
  mobileNavBackground: c.night,
  mobileNavItem: c.dim,
  mobileNavItemSelected: c.link,
  mobileAccountText: c.wire,
  mobileTransactionSelected: c.link,
  mobileViewTheme: c.night,
  mobileConfigServerViewTheme: c.night,
  modalBackground: c.panel,
  modalBorder: c.ruleStrong,
  menuBackground: c.panel2,
  menuBorder: c.ruleStrong,
  upcomingBackground: c.wireBg,
  upcomingText: c.wire,
  noteTagBackground: c.panel2,
  noteTagBackgroundHover: c.hover,
  noteTagText: c.wire,
  reportsRed: c.flare,
  reportsBlue: c.wire,
  reportsGreen: c.volt,
  reportsGray: c.dim,
  reportsLabel: c.text2,
  reportsInnerLabel: c.night,
  reportsNumberPositive: c.volt,
  reportsNumberNegative: c.flare,
  reportsNumberNeutral: c.dim,
  reportsChartFill: c.volt,
  budgetCurrentMonth: c.panel,
  budgetOtherMonth: c.night,
  budgetHeaderCurrentMonth: c.panel,
  budgetHeaderOtherMonth: c.night,
  floatingActionBarBackground: c.panel2,
  floatingActionBarBorder: c.ruleStrong,
  floatingActionBarText: c.text,
  calendarBackground: c.panel,
  calendarItemBackground: c.panel2,
  calendarSelectedBackground: c.accent,
  calendarSelectedText: c.onAccent,
  overlayBackground: c.overlay,
});

function buildColors(c: Colors) {
  const result: Record<string, unknown> = { ...colors };
  for (const [name, value] of Object.entries({ ...baseFor(c), ...directFor(c) })) {
    if (name in result) {
      result[name] = { ...(result[name] as object), ...raw(value as string) };
      delete (result[name] as Record<string, unknown>).light;
      delete (result[name] as Record<string, unknown>).dark;
      delete (result[name] as Record<string, unknown>).midnight;
    }
  }
  return result as typeof colors;
}

export const actualPaletteCss = generatePaletteCss(palette);

const cache = new Map<Colors, string>();
export function actualThemeCss(c: Colors, mode: Mode) {
  let css = cache.get(c);
  if (css == null) {
    css = generateThemeCss(mode, buildColors(c), palette);
    cache.set(c, css);
  }
  return css;
}
