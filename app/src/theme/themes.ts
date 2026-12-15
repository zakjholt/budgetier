// Budgetier's themes. A theme is a set of values (colours for light and dark,
// fonts, how labels look, how round corners are, shadows, icon line weight and
// motion) that the stylesheets read as CSS variables. Screens and layout are
// the same in every theme; a theme may add a small stylesheet of its own for
// touches values can't express (see gumdrop.css).
import { signal } from './tokens';

export type ThemeId = 'signal' | 'gumdrop';
export type Mode = 'light' | 'dark';
export type ModePref = Mode | 'system';

// Colour roles. "volt" is money you have, "flare" is overspending, "wire" is
// scheduled or informational; "accent" fills buttons and switches and "link"
// is tappable text.
export type Colors = {
  night: string; // page background
  panel: string;
  panel2: string;
  hover: string;
  rule: string;
  ruleStrong: string;
  text: string;
  text2: string;
  dim: string;
  volt: string;
  voltBg: string;
  accent: string;
  accentBg: string;
  onAccent: string;
  link: string;
  flare: string;
  flareBg: string;
  flareFill: string;
  onFlare: string;
  flareLine: string;
  flareEdge: string;
  wire: string;
  wireBg: string;
  danger: string;
  dangerBg: string;
  overlay: string;
  shadowPop: string;
  cardShadow: string;
  cardLine: string;
  tints: [string, string, string, string];
};

export type Theme = {
  id: ThemeId;
  name: string;
  description: string;
  colors: Record<Mode, Colors>;
  sans: string;
  mono: string;
  // Labels: Signal's are small capitals in the number font.
  labelFont: string;
  labelCase: 'uppercase' | 'none';
  labelTrack: number; // multiplies each label's letter spacing
  // Every corner in the app is its Signal size times this.
  round: number;
  iconStroke: number;
  pressScale: number;
  ease: { slide: string; sheet: string; pop: string };
};

const plex = { sans: "'IBM Plex Sans', system-ui, sans-serif", mono: "'IBM Plex Mono', ui-monospace, monospace" };
const nunito = "'Nunito', system-ui, sans-serif";

export const themes: Record<ThemeId, Theme> = {
  signal: {
    id: 'signal',
    name: 'Signal',
    description: 'Crisp and number-dense',
    ...plex,
    labelFont: plex.mono,
    labelCase: 'uppercase',
    labelTrack: 1,
    round: 1,
    iconStroke: 1.6,
    pressScale: 0.96,
    ease: { slide: 'cubic-bezier(.2, .8, .2, 1)', sheet: 'cubic-bezier(.2, .9, .25, 1)', pop: 'cubic-bezier(.3, 1.6, .5, 1)' },
    colors: {
      dark: {
        night: signal.night,
        panel: signal.panel,
        panel2: signal.panel2,
        hover: signal.hover,
        rule: signal.rule,
        ruleStrong: signal.ruleStrong,
        text: signal.text,
        text2: signal.text2,
        dim: signal.dim,
        volt: signal.volt,
        voltBg: signal.voltBg,
        accent: signal.volt,
        accentBg: signal.voltBg,
        onAccent: signal.night,
        link: signal.volt,
        flare: signal.flare,
        flareBg: signal.flareBg,
        flareFill: signal.flare,
        onFlare: '#1A0F06',
        flareLine: 'rgba(255, 149, 72, .25)',
        flareEdge: 'rgba(255, 149, 72, .45)',
        wire: signal.wire,
        wireBg: signal.wireBg,
        danger: signal.danger,
        dangerBg: 'rgba(255, 107, 107, .12)',
        overlay: 'rgba(5, 6, 8, .72)',
        shadowPop: '0 8px 24px rgba(0, 0, 0, .4)',
        cardShadow: 'none',
        cardLine: signal.rule,
        tints: ['#c9a0ff', '#6fd6c6', '#f2c94c', '#ff8fa3'],
      },
      light: {
        night: '#F3F4F1',
        panel: '#FFFFFF',
        panel2: '#ECEEEA',
        hover: '#E6E9E4',
        rule: '#DFE2DD',
        ruleStrong: '#CDD1CB',
        text: '#15181C',
        text2: '#3C434B',
        dim: '#5F6770',
        volt: '#457000',
        voltBg: '#E6F5CC',
        accent: signal.volt,
        accentBg: '#E6F5CC',
        onAccent: '#15181C',
        link: '#457000',
        flare: '#B8500A',
        flareBg: '#FFE8D8',
        flareFill: signal.flare,
        onFlare: '#1A0F06',
        flareLine: 'rgba(184, 80, 10, .25)',
        flareEdge: 'rgba(184, 80, 10, .45)',
        wire: '#1D68C4',
        wireBg: '#E2EDFB',
        danger: '#C9302C',
        dangerBg: '#FDE5E4',
        overlay: 'rgba(21, 24, 28, .4)',
        shadowPop: '0 8px 24px rgba(21, 24, 28, .16)',
        cardShadow: 'none',
        cardLine: '#DFE2DD',
        tints: ['#8A4FD6', '#0F8A7E', '#A77A00', '#C2416A'],
      },
    },
  },
  gumdrop: {
    id: 'gumdrop',
    name: 'Gumdrop',
    description: 'Soft pastels, round everything',
    sans: nunito,
    mono: nunito,
    labelFont: nunito,
    labelCase: 'none',
    labelTrack: 0,
    round: 1.7,
    iconStroke: 2.1,
    pressScale: 0.93,
    ease: { slide: 'cubic-bezier(.2, 1.05, .3, 1)', sheet: 'cubic-bezier(.25, 1.25, .4, 1)', pop: 'cubic-bezier(.3, 2, .5, 1)' },
    colors: {
      dark: {
        night: '#1D1729',
        panel: '#2A2139',
        panel2: '#372C4A',
        hover: '#3A2F4E',
        rule: '#3D3252',
        ruleStrong: '#4A3D62',
        text: '#F7F0FF',
        text2: '#DCCFEE',
        dim: '#AB9CC2',
        volt: '#7FE7B6',
        voltBg: 'rgba(127, 231, 182, .16)',
        accent: '#FF85B5',
        accentBg: 'rgba(255, 133, 181, .16)',
        onAccent: '#2A0A1A',
        link: '#FF9CC4',
        flare: '#FFA26B',
        flareBg: 'rgba(255, 162, 107, .18)',
        flareFill: '#FFA26B',
        onFlare: '#2A1200',
        flareLine: 'rgba(255, 162, 107, .3)',
        flareEdge: 'rgba(255, 162, 107, .5)',
        wire: '#AAB9FF',
        wireBg: 'rgba(170, 185, 255, .16)',
        danger: '#FF7A8A',
        dangerBg: 'rgba(255, 122, 138, .14)',
        overlay: 'rgba(14, 10, 22, .72)',
        shadowPop: '0 12px 32px rgba(0, 0, 0, .45)',
        cardShadow: '0 8px 22px rgba(0, 0, 0, .3)',
        cardLine: 'transparent',
        tints: ['#FF9CC8', '#C9A0FF', '#7FE7B6', '#FFD27A'],
      },
      light: {
        night: '#FFF4F8',
        panel: '#FFFFFF',
        panel2: '#FCE9F2',
        hover: '#F9E1EC',
        rule: '#F5E1EB',
        ruleStrong: '#ECD2DF',
        text: '#3A2449',
        text2: '#5E4870',
        dim: '#7A6689',
        volt: '#10804F',
        voltBg: '#D9F6E8',
        accent: '#D23A72',
        accentBg: '#FCE3EC',
        onAccent: '#FFFFFF',
        link: '#C2306A',
        flare: '#C64A06',
        flareBg: '#FFE6D6',
        flareFill: '#FF8A4C',
        onFlare: '#3A1500',
        flareLine: 'rgba(198, 74, 6, .25)',
        flareEdge: 'rgba(198, 74, 6, .45)',
        wire: '#4A5FE0',
        wireBg: '#E4E8FF',
        danger: '#CC2F3F',
        dangerBg: '#FDE4E7',
        overlay: 'rgba(58, 36, 73, .4)',
        shadowPop: '0 12px 32px rgba(58, 36, 73, .18)',
        cardShadow: '0 8px 22px rgba(210, 58, 114, .10), 0 1px 3px rgba(58, 36, 73, .06)',
        cardLine: 'transparent',
        tints: ['#D23A72', '#7C4DEA', '#0F8A7E', '#B7791F'],
      },
    },
  },
};

export const themeIds = Object.keys(themes) as ThemeId[];

const kebab = (name: string) => name.replace(/[A-Z0-9]/g, m => `-${m.toLowerCase()}`);

// The CSS variables for one theme in one mode. Names match theme.css.
export function themeVars(theme: Theme, mode: Mode): Record<string, string> {
  const c = theme.colors[mode];
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(c)) {
    if (name === 'tints') continue;
    vars[`--${kebab(name)}`] = value as string;
  }
  c.tints.forEach((tint, i) => (vars[`--tint-${i + 1}`] = tint));
  vars['--sans'] = theme.sans;
  vars['--mono'] = theme.mono;
  vars['--label-font'] = theme.labelFont;
  vars['--label-case'] = theme.labelCase;
  vars['--label-track'] = String(theme.labelTrack);
  vars['--round'] = String(theme.round);
  vars['--icon-stroke'] = String(theme.iconStroke);
  vars['--press-scale'] = String(theme.pressScale);
  vars['--ease-slide'] = theme.ease.slide;
  vars['--ease-sheet'] = theme.ease.sheet;
  vars['--ease-pop'] = theme.ease.pop;
  return vars;
}
