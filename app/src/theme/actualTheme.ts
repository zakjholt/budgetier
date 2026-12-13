// Actual's own screens and dialogs (menus, rule and schedule editors,
// settings, report editors) read their colours from CSS variables. This file
// builds those variables from Actual's dark theme with Signal's palette laid
// over it, so every screen we reuse from Actual looks like part of Signal.
import { colors } from '#actual-theme-source/colors';
import { generatePaletteCss, generateThemeCss } from '#actual-theme-source/generate';
import { palette } from '#actual-theme-source/palette';

import { signal } from './tokens';

type Token = keyof typeof colors;

const raw = (value: string) => ({ all: { raw: value } });

// Base tokens: Actual derives hover, subtle and contrast shades from these.
const base: Partial<Record<Token, string>> = {
  accent: signal.volt,
  backgroundPage: signal.night,
  background: signal.panel,
  backgroundRaised: signal.panel2,
  backgroundHover: signal.hover,
  border: signal.rule,
  borderStrong: signal.ruleStrong,
  text: signal.text,
  textSecondary: signal.text2,
  textTertiary: signal.dim,
  success: signal.volt,
  warning: signal.flare,
  error: signal.danger,
  info: signal.wire,
};

// Tokens that Actual's dark theme sets straight from its own palette.
const direct: Partial<Record<Token, string>> = {
  pageBackgroundTopLeft: signal.night,
  pageBackgroundBottomRight: signal.night,
  pageBackgroundLineTop: signal.volt,
  pageBackgroundLineMid: signal.night,
  pageBackgroundLineBottom: signal.rule,
  pageTextPositive: signal.volt,
  pageTextLink: signal.wire,
  pageTextLinkLight: signal.wire,
  tableTextItemAdded: signal.volt,
  tableRowBackgroundHighlightText: signal.text,
  numberPositive: signal.volt,
  numberNegative: signal.flare,
  numberNeutral: signal.dim,
  budgetNumberNegative: signal.flare,
  budgetNumberZero: signal.dim,
  budgetNumberNeutral: signal.text,
  budgetNumberPositive: signal.volt,
  templateNumberFunded: signal.volt,
  templateNumberUnderFunded: signal.flare,
  toBudgetPositive: signal.volt,
  toBudgetZero: signal.volt,
  toBudgetNegative: signal.flare,
  mobileHeaderBackground: signal.night,
  mobileHeaderText: signal.text,
  mobileHeaderTextSubdued: signal.dim,
  mobileHeaderTextHover: signal.hover,
  mobilePageBackground: signal.night,
  mobileNavBackground: signal.night,
  mobileNavItem: signal.dim,
  mobileNavItemSelected: signal.volt,
  mobileAccountText: signal.wire,
  mobileTransactionSelected: signal.volt,
  mobileViewTheme: signal.night,
  mobileConfigServerViewTheme: signal.night,
  modalBackground: signal.panel,
  modalBorder: signal.ruleStrong,
  menuBackground: signal.panel2,
  menuBorder: signal.ruleStrong,
  upcomingBackground: signal.wireBg,
  upcomingText: signal.wire,
  noteTagBackground: signal.panel2,
  noteTagBackgroundHover: signal.hover,
  noteTagText: signal.wire,
  reportsRed: signal.flare,
  reportsBlue: signal.wire,
  reportsGreen: signal.volt,
  reportsGray: signal.dim,
  reportsLabel: signal.text2,
  reportsInnerLabel: signal.night,
  reportsNumberPositive: signal.volt,
  reportsNumberNegative: signal.flare,
  reportsNumberNeutral: signal.dim,
  reportsChartFill: signal.volt,
  budgetCurrentMonth: signal.panel,
  budgetOtherMonth: signal.night,
  budgetHeaderCurrentMonth: signal.panel,
  budgetHeaderOtherMonth: signal.night,
  floatingActionBarBackground: signal.panel2,
  floatingActionBarBorder: signal.ruleStrong,
  floatingActionBarText: signal.text,
  calendarBackground: signal.panel,
  calendarItemBackground: signal.panel2,
  calendarSelectedBackground: signal.volt,
  calendarSelectedText: signal.night,
  overlayBackground: 'rgba(5, 6, 8, 0.72)',
};

function buildColors() {
  const result: Record<string, unknown> = { ...colors };
  for (const [name, value] of Object.entries({ ...base, ...direct })) {
    if (name in result) {
      result[name] = { ...(result[name] as object), ...raw(value as string) };
      delete (result[name] as Record<string, unknown>).light;
      delete (result[name] as Record<string, unknown>).dark;
      delete (result[name] as Record<string, unknown>).midnight;
    }
  }
  return result as typeof colors;
}

export const signalPaletteCss = generatePaletteCss(palette);
export const signalActualThemeCss = generateThemeCss('dark', buildColors(), palette);
