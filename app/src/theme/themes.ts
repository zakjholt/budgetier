// Budgetier's themes. A theme is a set of values (colours for light and dark,
// fonts, how labels look, how round corners are, shadows, icon line weight and
// motion) that the stylesheets read as CSS variables. Screens and layout are
// the same in every theme; a theme may add a small stylesheet of its own for
// touches values can't express (see cards.css and the theme's own .css).
import { signal } from './tokens';

export type ThemeId = 'signal' | 'gumdrop' | 'ledger' | 'terminal' | 'tide' | 'moss';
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
  // 'flat' runs lists edge to edge with hairlines, like Signal. 'cards' puts
  // them in soft inset cards with pill shapes and a floating tab bar
  // (cards.css).
  shape: 'flat' | 'cards';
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
const sourceSans = "'Source Sans 3', system-ui, sans-serif";
const sourceSerif = "'Source Serif 4', Georgia, serif";
const jetbrains = "'JetBrains Mono', ui-monospace, monospace";
const manrope = "'Manrope', system-ui, sans-serif";
const figtree = "'Figtree', system-ui, sans-serif";

export const themes: Record<ThemeId, Theme> = {
  signal: {
    id: 'signal',
    name: 'Signal',
    description: 'Crisp and number-dense',
    shape: 'flat',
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
    shape: 'cards',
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
  ledger: {
    id: 'ledger',
    name: 'Ledger',
    description: 'Paper and ink, serif figures',
    shape: 'flat',
    sans: sourceSans,
    mono: sourceSerif,
    labelFont: sourceSerif,
    labelCase: 'uppercase',
    labelTrack: 1,
    round: 0.6,
    iconStroke: 1.5,
    pressScale: 0.97,
    ease: { slide: 'cubic-bezier(.2, .8, .2, 1)', sheet: 'cubic-bezier(.2, .9, .25, 1)', pop: 'cubic-bezier(.3, 1.3, .5, 1)' },
    colors: {
      dark: {
        night: '#15171C',
        panel: '#1D2027',
        panel2: '#252932',
        hover: '#2A2F39',
        rule: '#2E333D',
        ruleStrong: '#3B414D',
        text: '#EDE6D6',
        text2: '#CFC7B5',
        dim: '#A39C8B',
        volt: '#94CF8E',
        voltBg: 'rgba(148, 207, 142, .14)',
        accent: '#E8D9B0',
        accentBg: 'rgba(232, 217, 176, .14)',
        onAccent: '#15171C',
        link: '#E8D9B0',
        flare: '#F2937A',
        flareBg: 'rgba(242, 147, 122, .15)',
        flareFill: '#EA7E60',
        onFlare: '#1E0D07',
        flareLine: 'rgba(242, 147, 122, .25)',
        flareEdge: 'rgba(242, 147, 122, .45)',
        wire: '#93B8EA',
        wireBg: 'rgba(147, 184, 234, .14)',
        danger: '#F2887A',
        dangerBg: 'rgba(242, 136, 122, .13)',
        overlay: 'rgba(8, 9, 12, .72)',
        shadowPop: '0 8px 24px rgba(0, 0, 0, .4)',
        cardShadow: 'none',
        cardLine: '#2E333D',
        tints: ['#C7A8E8', '#7FCFC2', '#E3C36A', '#F0A0B0'],
      },
      light: {
        night: '#F6F1E6',
        panel: '#FFFDF8',
        panel2: '#EFE8D9',
        hover: '#EAE2D0',
        rule: '#E3D9C6',
        ruleStrong: '#D2C5AD',
        text: '#1E2430',
        text2: '#3D4452',
        dim: '#686254',
        volt: '#1F6B3A',
        voltBg: '#E3EFDF',
        accent: '#1E3A5F',
        accentBg: '#E1E7EF',
        onAccent: '#FFFDF8',
        link: '#1E3A5F',
        flare: '#A8321F',
        flareBg: '#F7E0D8',
        flareFill: '#B83A24',
        onFlare: '#FFF8F2',
        flareLine: 'rgba(168, 50, 31, .25)',
        flareEdge: 'rgba(168, 50, 31, .45)',
        wire: '#2D5C8F',
        wireBg: '#E1EAF4',
        danger: '#A8321F',
        dangerBg: '#F7E0D8',
        overlay: 'rgba(30, 36, 48, .4)',
        shadowPop: '0 8px 24px rgba(30, 36, 48, .16)',
        cardShadow: 'none',
        cardLine: '#E3D9C6',
        tints: ['#6E3FA8', '#0F7A70', '#8A6400', '#A83A5E'],
      },
    },
  },
  terminal: {
    id: 'terminal',
    name: 'Terminal',
    description: 'Green screen, all monospace',
    shape: 'flat',
    sans: jetbrains,
    mono: jetbrains,
    labelFont: jetbrains,
    labelCase: 'uppercase',
    labelTrack: 1,
    round: 0.25,
    iconStroke: 1.5,
    pressScale: 0.97,
    ease: { slide: 'cubic-bezier(.2, .8, .2, 1)', sheet: 'cubic-bezier(.2, .9, .25, 1)', pop: 'cubic-bezier(.2, .8, .2, 1)' },
    colors: {
      dark: {
        night: '#070B08',
        panel: '#0D140F',
        panel2: '#132017',
        hover: '#172619',
        rule: '#1C2E21',
        ruleStrong: '#28412F',
        text: '#C9F5D3',
        text2: '#A3D9AF',
        dim: '#79A984',
        volt: '#4DFF88',
        voltBg: 'rgba(77, 255, 136, .12)',
        accent: '#4DFF88',
        accentBg: 'rgba(77, 255, 136, .12)',
        onAccent: '#031007',
        link: '#4DFF88',
        flare: '#FFB443',
        flareBg: 'rgba(255, 180, 67, .14)',
        flareFill: '#FFB443',
        onFlare: '#1A0F00',
        flareLine: 'rgba(255, 180, 67, .25)',
        flareEdge: 'rgba(255, 180, 67, .45)',
        wire: '#5FD4FF',
        wireBg: 'rgba(95, 212, 255, .12)',
        danger: '#FF6B61',
        dangerBg: 'rgba(255, 107, 97, .12)',
        overlay: 'rgba(2, 4, 2, .78)',
        shadowPop: '0 8px 24px rgba(0, 0, 0, .5)',
        cardShadow: 'none',
        cardLine: '#1C2E21',
        tints: ['#4DFF88', '#5FD4FF', '#FFB443', '#FF7FD1'],
      },
      light: {
        night: '#F2F0E3',
        panel: '#FBFAF2',
        panel2: '#E4ECD9',
        hover: '#DCE5D0',
        rule: '#D6DCC9',
        ruleStrong: '#BFC8B0',
        text: '#13281A',
        text2: '#2D4434',
        dim: '#53655A',
        volt: '#0B7A35',
        voltBg: '#D7F0DE',
        accent: '#0B7A35',
        accentBg: '#D7F0DE',
        onAccent: '#F7FFF8',
        link: '#0B7A35',
        flare: '#9C5400',
        flareBg: '#FBE8CC',
        flareFill: '#E08A00',
        onFlare: '#1A0F00',
        flareLine: 'rgba(156, 84, 0, .25)',
        flareEdge: 'rgba(156, 84, 0, .45)',
        wire: '#0A64A0',
        wireBg: '#DDEEF8',
        danger: '#B3261E',
        dangerBg: '#FBE3E1',
        overlay: 'rgba(19, 40, 26, .4)',
        shadowPop: '0 8px 24px rgba(19, 40, 26, .16)',
        cardShadow: 'none',
        cardLine: '#D6DCC9',
        tints: ['#0B7A35', '#0A64A0', '#9C5400', '#A0307A'],
      },
    },
  },
  tide: {
    id: 'tide',
    name: 'Tide',
    description: 'Calm sea colours, soft cards',
    shape: 'cards',
    sans: manrope,
    mono: manrope,
    labelFont: manrope,
    labelCase: 'none',
    labelTrack: 0,
    round: 1.5,
    iconStroke: 1.9,
    pressScale: 0.94,
    ease: { slide: 'cubic-bezier(.2, .95, .3, 1)', sheet: 'cubic-bezier(.25, 1.1, .4, 1)', pop: 'cubic-bezier(.3, 1.6, .5, 1)' },
    colors: {
      dark: {
        night: '#0B1A24',
        panel: '#13293A',
        panel2: '#1A3447',
        hover: '#1E3A4F',
        rule: '#20394D',
        ruleStrong: '#2B4A61',
        text: '#E8F4FA',
        text2: '#C3D9E6',
        dim: '#93ADBF',
        volt: '#5EE0C0',
        voltBg: 'rgba(94, 224, 192, .15)',
        accent: '#55BDF5',
        accentBg: 'rgba(85, 189, 245, .16)',
        onAccent: '#04202F',
        link: '#7ACDF7',
        flare: '#FF9F80',
        flareBg: 'rgba(255, 159, 128, .16)',
        flareFill: '#FF9A7A',
        onFlare: '#2A0D04',
        flareLine: 'rgba(255, 159, 128, .3)',
        flareEdge: 'rgba(255, 159, 128, .5)',
        wire: '#B9A9FF',
        wireBg: 'rgba(185, 169, 255, .15)',
        danger: '#FF7F7A',
        dangerBg: 'rgba(255, 127, 122, .14)',
        overlay: 'rgba(4, 12, 18, .72)',
        shadowPop: '0 12px 32px rgba(0, 0, 0, .45)',
        cardShadow: '0 8px 22px rgba(0, 0, 0, .3)',
        cardLine: 'transparent',
        tints: ['#7ACDF7', '#5EE0C0', '#B9A9FF', '#FFC27A'],
      },
      light: {
        night: '#EEF6F9',
        panel: '#FFFFFF',
        panel2: '#E2EFF4',
        hover: '#D9EAF1',
        rule: '#D8E7EE',
        ruleStrong: '#C3D7E1',
        text: '#0E2A3A',
        text2: '#34505F',
        dim: '#557080',
        volt: '#0A7A63',
        voltBg: '#D5F2EA',
        accent: '#0F6E9E',
        accentBg: '#DDEFF8',
        onAccent: '#FFFFFF',
        link: '#0F6E9E',
        flare: '#B5431C',
        flareBg: '#FCE5DB',
        flareFill: '#F07A52',
        onFlare: '#2A0D04',
        flareLine: 'rgba(181, 67, 28, .25)',
        flareEdge: 'rgba(181, 67, 28, .45)',
        wire: '#5B4BC4',
        wireBg: '#ECE8FF',
        danger: '#C0352B',
        dangerBg: '#FCE4E2',
        overlay: 'rgba(14, 42, 58, .4)',
        shadowPop: '0 12px 32px rgba(14, 42, 58, .18)',
        cardShadow: '0 8px 22px rgba(15, 110, 158, .10), 0 1px 3px rgba(14, 42, 58, .06)',
        cardLine: 'transparent',
        tints: ['#0F6E9E', '#0A7A63', '#5B4BC4', '#B5431C'],
      },
    },
  },
  moss: {
    id: 'moss',
    name: 'Moss',
    description: 'Earthy greens, quiet outlines',
    shape: 'cards',
    sans: figtree,
    mono: figtree,
    labelFont: figtree,
    labelCase: 'none',
    labelTrack: 0,
    round: 1.15,
    iconStroke: 1.8,
    pressScale: 0.95,
    ease: { slide: 'cubic-bezier(.2, .85, .25, 1)', sheet: 'cubic-bezier(.2, .9, .3, 1)', pop: 'cubic-bezier(.3, 1.4, .5, 1)' },
    colors: {
      dark: {
        night: '#171A15',
        panel: '#20241D',
        panel2: '#2A2F26',
        hover: '#2E3429',
        rule: '#31372C',
        ruleStrong: '#3F4638',
        text: '#ECEADF',
        text2: '#CFCCBC',
        dim: '#A3A190',
        volt: '#A8D483',
        voltBg: 'rgba(168, 212, 131, .14)',
        accent: '#A8D483',
        accentBg: 'rgba(168, 212, 131, .14)',
        onAccent: '#172010',
        link: '#B6DC95',
        flare: '#EB9A70',
        flareBg: 'rgba(235, 154, 112, .16)',
        flareFill: '#E08A5E',
        onFlare: '#22100A',
        flareLine: 'rgba(235, 154, 112, .28)',
        flareEdge: 'rgba(235, 154, 112, .48)',
        wire: '#A1BCDA',
        wireBg: 'rgba(161, 188, 218, .14)',
        danger: '#F2867A',
        dangerBg: 'rgba(242, 134, 122, .13)',
        overlay: 'rgba(10, 12, 9, .72)',
        shadowPop: '0 10px 28px rgba(0, 0, 0, .4)',
        cardShadow: '0 1px 2px rgba(0, 0, 0, .2)',
        cardLine: '#343B2E',
        tints: ['#A8D483', '#E3B86A', '#A1BCDA', '#D9A0C0'],
      },
      light: {
        night: '#F4F1EA',
        panel: '#FDFCF8',
        panel2: '#ECE7DC',
        hover: '#E6E0D3',
        rule: '#E2DCCF',
        ruleStrong: '#D2CABA',
        text: '#2A2C24',
        text2: '#4A4C40',
        dim: '#686658',
        volt: '#3F7133',
        voltBg: '#E2EDD8',
        accent: '#3F6B45',
        accentBg: '#E1EBDF',
        onAccent: '#FFFFFF',
        link: '#3F6B45',
        flare: '#A84A22',
        flareBg: '#F6E2D6',
        flareFill: '#AC4D26',
        onFlare: '#FFF6F0',
        flareLine: 'rgba(168, 74, 34, .25)',
        flareEdge: 'rgba(168, 74, 34, .45)',
        wire: '#40627F',
        wireBg: '#E2EAF1',
        danger: '#B03A2E',
        dangerBg: '#F7E1DE',
        overlay: 'rgba(42, 44, 36, .4)',
        shadowPop: '0 10px 28px rgba(42, 44, 36, .16)',
        cardShadow: '0 1px 2px rgba(42, 44, 36, .04)',
        cardLine: '#E0D9CB',
        tints: ['#3F7133', '#8A6400', '#40627F', '#9A4A6E'],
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
