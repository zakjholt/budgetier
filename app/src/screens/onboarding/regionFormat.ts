// A new budget starts with the phone's way of writing amounts and dates, and
// its first day of the week. Only new budgets: a budget that exists keeps the
// format it has, since every device that opens it shares it.
import type { SyncedPrefs } from '@actual-app/core/types/prefs';

type RegionPrefs = Pick<SyncedPrefs, 'numberFormat' | 'dateFormat' | 'firstDayOfWeekIdx'>;

// Actual's defaults; a region that writes the same way saves nothing.
const DEFAULTS = { numberFormat: 'comma-dot', dateFormat: 'MM/dd/yyyy', firstDayOfWeekIdx: '0' };

/** The phone's language and region, like en-GB. */
export function phoneLocale(): string {
  try {
    return navigator.languages?.[0] || navigator.language || Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return 'en-US';
  }
}

export function numberFormatFor(locale: string): string | null {
  let parts: Intl.NumberFormatPart[];
  try {
    parts = new Intl.NumberFormat(locale).formatToParts(1234567.89);
  } catch {
    return null;
  }
  const group = parts.find(p => p.type === 'group')?.value;
  const decimal = parts.find(p => p.type === 'decimal')?.value;
  const integers = parts.filter(p => p.type === 'integer').map(p => p.value);
  if (decimal === '.' && group === ',') return integers.length === 3 && integers[1].length === 2 ? 'comma-dot-in' : 'comma-dot';
  if (decimal === ',' && group === '.') return 'dot-comma';
  if (decimal === ',' && group != null && /^\s$/u.test(group)) return 'space-comma';
  if (decimal === '.' && (group === "'" || group === '’')) return 'apostrophe-dot';
  return null;
}

export function dateFormatFor(locale: string): string | null {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(2026, 10, 25));
  } catch {
    return null;
  }
  const order = parts.filter(p => p.type === 'year' || p.type === 'month' || p.type === 'day').map(p => p.type).join(' ');
  const sep = parts.find(p => p.type === 'literal')?.value.trim().charAt(0);
  if (order === 'month day year') return sep === '.' ? 'MM.dd.yyyy' : 'MM/dd/yyyy';
  if (order === 'day month year') return sep === '.' ? 'dd.MM.yyyy' : sep === '-' ? 'dd-MM-yyyy' : 'dd/MM/yyyy';
  if (order === 'year month day') return 'yyyy-MM-dd';
  return null;
}

// Where Intl can't say, the regions known to start the week on Sunday.
const SUNDAY_REGIONS = new Set(['US', 'CA', 'MX', 'BR', 'JP', 'KR', 'TW', 'HK', 'IL', 'PH', 'IN', 'ZA']);

export function firstDayFor(locale: string): string | null {
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    // Intl counts Monday as 1 and Sunday as 7; Actual counts Sunday as 0.
    if (info?.firstDay) return String(info.firstDay % 7);
    const region = loc.maximize().region;
    if (!region) return null;
    return SUNDAY_REGIONS.has(region) ? '0' : '1';
  } catch {
    return null;
  }
}

/** What to save in a new budget for this locale: only what differs from Actual's defaults. */
export function regionPrefs(locale: string): RegionPrefs {
  const found = { numberFormat: numberFormatFor(locale), dateFormat: dateFormatFor(locale), firstDayOfWeekIdx: firstDayFor(locale) };
  const prefs: Record<string, string> = {};
  for (const [key, value] of Object.entries(found)) {
    if (value && value !== DEFAULTS[key as keyof typeof DEFAULTS]) prefs[key] = value;
  }
  return prefs as RegionPrefs;
}
