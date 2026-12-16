// The bridge to Budgetier's Android home screen widget. The budget engine only
// runs while the app is open, so the app writes a small snapshot of every saved
// view (already formatted, in the app's colours) and the widget draws it.
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import * as monthUtils from '@actual-app/core/shared/months';
import type { CategoryEntity } from '@actual-app/core/types/models';

import { useCategories } from '@actual-app/web/src/hooks/useCategories';
import { useFormat } from '@actual-app/web/src/hooks/useFormat';
import { useLocale } from '@actual-app/web/src/hooks/useLocale';
import { usePrivacyMode } from '@actual-app/web/src/hooks/usePrivacyMode';
import { useSyncedPref } from '@actual-app/web/src/hooks/useSyncedPref';

import { themes } from '../theme/themes';
import type { Colors } from '../theme/themes';
import { useAppearance } from '../theme/appearance';

import { useCategoryNumbers, useSelectedView, useViews } from './useViews';
import { daysLeft, liveCategories, perDay, usedPercent, viewTotals } from './views';
import type { BudgetView, CategoryNumbers } from './views';

type Plugin = {
  setSnapshot(options: { json: string }): Promise<void>;
  requestPin(options: { viewId: string }): Promise<{ supported: boolean }>;
};

const Native = registerPlugin<Plugin>('BudgetWidgets');

export const VIEW_URL = 'actualbudget://view';

// The address that launched the app is only acted on once per run.
let launchHandled = false;

export function widgetsSupported() {
  return Capacitor.getPlatform() === 'android';
}

/** Ask Android to put a widget for this view on the home screen. */
export async function pinViewWidget(viewId: string): Promise<boolean> {
  if (!widgetsSupported()) return false;
  try {
    const { supported } = await Native.requestPin({ viewId });
    return supported;
  } catch {
    return false;
  }
}

/** A CSS colour as Android's #AARRGGBB, or null when it can't be read. */
export function toArgb(css: string): string | null {
  const c = css.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(c);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map(x => x + x).join('');
    if (h.length === 6) return `#FF${h.toUpperCase()}`;
    if (h.length === 8) return `#${h.slice(6).toUpperCase()}${h.slice(0, 6).toUpperCase()}`;
    return null;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(c);
  if (rgb) {
    const ch = (v: string) => Math.max(0, Math.min(255, Math.round(Number(v))));
    let a = 1;
    if (rgb[4]) a = rgb[4].endsWith('%') ? Number(rgb[4].slice(0, -1)) / 100 : Number(rgb[4]);
    const parts = [Math.round(Math.max(0, Math.min(1, a)) * 255), ch(rgb[1]), ch(rgb[2]), ch(rgb[3])];
    return `#${parts.map(p => p.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  }
  return null;
}

export type WidgetRow = { name: string; amount: string; over: boolean; pct: number };
export type WidgetView = {
  id: string;
  name: string;
  total: string;
  over: boolean;
  caption: string;
  note: string;
  rows: WidgetRow[];
};
export type WidgetSnapshot = {
  v: 1;
  month: string;
  updatedAt: number;
  privacy: boolean;
  colors: Record<'bg' | 'text' | 'text2' | 'dim' | 'good' | 'over' | 'track' | 'link', string>;
  round: number;
  strings: Record<'updated' | 'stale' | 'removed' | 'empty' | 'more', string>;
  views: WidgetView[];
};

export type WidgetLabels = {
  caption: (show: BudgetView['show'], name: string) => string;
  perDay: (amount: string, days: number) => string;
  over: (count: number) => string;
  strings: WidgetSnapshot['strings'];
};

export function widgetColors(c: Colors): WidgetSnapshot['colors'] {
  const pick = (v: string, fallback: string) => toArgb(v) ?? fallback;
  return {
    bg: pick(c.panel, '#FF15181C'),
    text: pick(c.text, '#FFFFFFFF'),
    text2: pick(c.text2, '#FFCCCCCC'),
    dim: pick(c.dim, '#FF888888'),
    good: pick(c.volt, '#FF9BE15D'),
    over: pick(c.flare, '#FFFF9548'),
    track: pick(c.rule, '#33FFFFFF'),
    link: pick(c.link, '#FF9BE15D'),
  };
}

/** Everything the widget shows, worked out from the live budget. */
export function buildSnapshot({
  views,
  categories,
  numbers,
  month,
  today,
  format,
  labels,
  colors,
  round,
  privacy,
  now,
}: {
  views: BudgetView[];
  categories: Array<{ id: string; name: string }>;
  numbers: (id: string) => CategoryNumbers | undefined;
  month: string;
  today: string;
  format: (amount: number) => string;
  labels: WidgetLabels;
  colors: WidgetSnapshot['colors'];
  round: number;
  privacy: boolean;
  now: number;
}): WidgetSnapshot {
  const days = daysLeft(month, today);
  return {
    v: 1,
    month,
    updatedAt: now,
    privacy,
    colors,
    round,
    strings: labels.strings,
    views: views.map(view => {
      const cats = liveCategories(view, categories);
      const totals = viewTotals(
        cats.map(c => c.id),
        numbers,
      );
      const daily = perDay(totals.balance, days);
      const amountFor = (n: CategoryNumbers) => {
        if (view.show === 'spent') return format(n.spent);
        if (view.show === 'perDay') {
          const d = perDay(n.balance, days);
          return d === null ? format(n.balance) : format(d);
        }
        return format(n.balance);
      };
      const total =
        view.show === 'spent'
          ? format(totals.spent)
          : view.show === 'perDay' && daily !== null
            ? format(daily)
            : format(totals.balance);
      return {
        id: view.id,
        name: view.name,
        total,
        over: totals.balance < 0,
        caption: labels.caption(view.show, view.name),
        note:
          totals.over > 0
            ? labels.over(totals.over)
            : view.show !== 'perDay' && daily !== null
              ? labels.perDay(format(daily), days)
              : '',
        rows: cats.flatMap(c => {
          const n = numbers(c.id);
          if (!n) return [];
          return [{ name: c.name, amount: amountFor(n), over: n.balance < 0, pct: usedPercent(n) }];
        }),
      };
    }),
  };
}

/** The view id in a widget's address, '' for no view, undefined if not one. */
export function viewIdFromUrl(url: string): string | undefined {
  if (!url.startsWith(VIEW_URL)) return undefined;
  const rest = url.slice(VIEW_URL.length);
  if (rest && !rest.startsWith('?') && !rest.startsWith('/')) return undefined;
  const query = rest.split('?')[1] ?? '';
  return new URLSearchParams(query).get('id') ?? '';
}

async function push(json: string) {
  // The time is stamped here so a write after a quiet spell still reads as fresh.
  const stamped = json.replace('"updatedAt":0', `"updatedAt":${Date.now()}`);
  try {
    await Native.setSnapshot({ json: stamped });
  } catch {
    // An older build without the widget: nothing to update.
  }
}

/**
 * Mounted once while a budget is open on Android: keeps the widget's snapshot
 * current and opens a view when a widget is tapped.
 */
export function WidgetBridge() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const format = useFormat();
  const locale = useLocale();
  const privacy = usePrivacyMode();
  const appearance = useAppearance();
  const [views] = useViews();
  const [, setSelected] = useSelectedView();
  const [budgetTypePref] = useSyncedPref('budgetType');
  const budgetType = budgetTypePref === 'tracking' ? 'tracking' : 'envelope';
  const { data: { list: categories } = { list: [] as CategoryEntity[] } } = useCategories();
  const month = monthUtils.currentMonth();
  const ids = useMemo(() => [...new Set(views.flatMap(v => v.categories))].sort(), [views]);
  const numbers = useCategoryNumbers(budgetType, month, ids);
  const ready = ids.every(id => numbers.has(id) || !categories.some(c => c.id === id));

  const json = useMemo(() => {
    if (!ready) return null;
    const theme = themes[appearance.theme] ?? themes.signal;
    const monthName = monthUtils.format(month, 'MMMM', locale);
    const snapshot = buildSnapshot({
      views,
      categories,
      numbers: id => numbers.get(id),
      month,
      today: monthUtils.currentDay(),
      format: amount => format(amount, 'financial'),
      labels: {
        caption: (show, name) =>
          show === 'spent'
            ? t('{{name}} · spent in {{month}}', { name, month: monthName })
            : show === 'perDay'
              ? t('{{name}} · left a day', { name })
              : t('{{name}} · left in {{month}}', { name, month: monthName }),
        perDay: (amount, days) => t('{{amount}} a day for {{count}} days', { amount, count: days }),
        over: count => t('{{count}} over budget', { count }),
        strings: {
          updated: t('Updated {{time}}', { time: '%s' }),
          stale: t('Open Budgetier to update this for the new month'),
          removed: t('This view was removed. Tap to pick another.'),
          empty: t('Save a view on the Budget screen to show it here'),
          more: t('{{count}} more', { count: 2 }).replace('2', '%d'),
        },
      },
      colors: widgetColors(theme.colors[appearance.mode]),
      round: theme.round,
      privacy,
      now: 0,
    });
    return JSON.stringify(snapshot);
  }, [appearance.mode, appearance.theme, categories, format, locale, month, numbers, privacy, ready, t, views]);

  // Write when the numbers settle, and straight away when the app goes to the
  // background, so the widget matches what was last on screen.
  const latest = useRef<string | null>(null);
  latest.current = json;
  useEffect(() => {
    if (!json) return;
    const timer = setTimeout(() => void push(json), 1200);
    return () => clearTimeout(timer);
  }, [json]);
  useEffect(() => {
    const listener = CapacitorApp.addListener('pause', () => {
      if (latest.current) void push(latest.current);
    });
    return () => {
      void listener.then(handle => handle.remove());
    };
  }, []);

  // A tapped widget opens the app at actualbudget://view?id=…
  const open = useRef<(url: string) => void>(() => undefined);
  open.current = (url: string) => {
    const id = viewIdFromUrl(url);
    if (id === undefined) return;
    if (id) setSelected(id);
    void navigate('/budget');
  };
  useEffect(() => {
    const listener = CapacitorApp.addListener('appUrlOpen', ({ url }) => open.current(url));
    if (!launchHandled) {
      launchHandled = true;
      void CapacitorApp.getLaunchUrl()
        .then(launch => {
          if (launch?.url) open.current(launch.url);
        })
        .catch(() => undefined);
    }
    return () => {
      void listener.then(handle => handle.remove());
    };
  }, []);

  return null;
}
