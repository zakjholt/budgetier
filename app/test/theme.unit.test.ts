import { readAppearance, setAppearance } from '../src/theme/appearance';
import { themeIds, themes, themeVars } from '../src/theme/themes';

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

afterEach(() => localStorage.clear());

test('every theme gives every value in both light and dark', () => {
  const names = Object.keys(themeVars(themes.signal, 'dark')).sort();
  expect(names).toContain('--accent');
  expect(names).toContain('--round');
  for (const id of themeIds) {
    for (const mode of ['light', 'dark'] as const) {
      const vars = themeVars(themes[id], mode);
      expect(Object.keys(vars).sort()).toEqual(names);
      for (const [name, value] of Object.entries(vars)) {
        expect(value, `${id} ${mode} ${name}`).toBeTruthy();
      }
    }
  }
});

test('Signal in dark keeps the colours the app had before themes', () => {
  const vars = themeVars(themes.signal, 'dark');
  expect(vars['--night'].toLowerCase()).toBe('#0d0f12');
  expect(vars['--volt'].toLowerCase()).toBe('#c8f25a');
  expect(vars['--accent'].toLowerCase()).toBe('#c8f25a');
  expect(vars['--round']).toBe('1');
});

test('the choice is saved on this phone and applied to the page', () => {
  expect(readAppearance()).toEqual({ theme: 'signal', mode: 'dark' });
  setAppearance({ theme: 'gumdrop', mode: 'light' });
  expect(JSON.parse(localStorage.getItem('budgetier.appearance')!)).toEqual({ theme: 'gumdrop', mode: 'light' });
  expect(document.documentElement.dataset.look).toBe('gumdrop');
  expect(document.documentElement.dataset.shape).toBe('cards');
  expect(document.documentElement.dataset.mode).toBe('light');
  expect(css('--night')).toBe(themes.gumdrop.colors.light.night);
  setAppearance({ theme: 'signal', mode: 'dark' });
  expect(css('--night')).toBe(themes.signal.colors.dark.night);
  expect(document.documentElement.dataset.shape).toBe('flat');
});

test('Ledger, Terminal, Tide and Moss can be picked, each with its own fonts', () => {
  for (const id of ['ledger', 'terminal', 'tide', 'moss'] as const) {
    setAppearance({ theme: id, mode: 'light' });
    expect(document.documentElement.dataset.look).toBe(id);
    expect(css('--night')).toBe(themes[id].colors.light.night);
    expect(css('--sans')).toBe(themes[id].sans);
    expect(readAppearance()).toEqual({ theme: id, mode: 'light' });
  }
  expect(themeIds).toEqual(['signal', 'gumdrop', 'ledger', 'terminal', 'tide', 'moss']);
});

test('a broken saved value falls back to Signal in dark', () => {
  localStorage.setItem('budgetier.appearance', '{"theme":"nope","mode":"purple"}');
  expect(readAppearance()).toEqual({ theme: 'signal', mode: 'dark' });
  localStorage.setItem('budgetier.appearance', 'not json');
  expect(readAppearance()).toEqual({ theme: 'signal', mode: 'dark' });
});
