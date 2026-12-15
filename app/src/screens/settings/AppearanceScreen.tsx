// Settings › Appearance: pick a theme and light or dark. Saved on this phone
// only, so each person sharing a budget keeps their own look.
import { useTranslation } from 'react-i18next';

import { setAppearance, useAppearance } from '../../theme/appearance';
import { themeIds, themes } from '../../theme/themes';
import type { ModePref, ThemeId } from '../../theme/themes';
import { Icon } from '../../ui/icons';
import { Header, Screen, Section, Segmented, cx } from '../../ui/kit';

function Swatches({ id }: { id: ThemeId }) {
  const { mode } = useAppearance();
  const c = themes[id].colors[mode];
  return (
    <span className="s-swatches" aria-hidden="true">
      {[c.night, c.accent, c.volt, c.flare].map((color, i) => (
        <i key={i} style={{ background: color }} />
      ))}
    </span>
  );
}

export function AppearanceScreen() {
  const { t } = useTranslation();
  const { theme, pref } = useAppearance();

  return (
    <Screen testId="appearance-screen" header={<Header back backLabel={t('Settings')} title={t('Appearance')} />}>
      <Section title={t('Theme')}>
        {themeIds.map(id => (
          <button
            key={id}
            type="button"
            className={cx('s-listrow', 's-themerow', id === theme && 's-themerow-on')}
            aria-pressed={id === theme}
            onClick={() => setAppearance({ theme: id })}
            data-testid={`theme-${id}`}
          >
            <Swatches id={id} />
            <span className="s-listrow-text">
              <span className="s-listrow-title">{themes[id].name}</span>
              <span className="s-listrow-sub">{t(themes[id].description)}</span>
            </span>
            {id === theme && <Icon name="check" size={18} className="t-link" />}
          </button>
        ))}
      </Section>

      <Section title={t('Light or dark')}>
        <div className="s-appearance-mode">
          <Segmented<ModePref>
            label={t('Light or dark')}
            value={pref}
            onChange={mode => setAppearance({ mode })}
            options={[
              { value: 'system', label: t('Match phone') },
              { value: 'light', label: t('Light') },
              { value: 'dark', label: t('Dark') },
            ]}
          />
        </div>
      </Section>

      <p className="s-hint s-appearance-hint">{t('Only this phone changes. Anyone else using this budget keeps their own look.')}</p>
    </Screen>
  );
}

export function useAppearanceLabel() {
  const { t } = useTranslation();
  const { theme, pref } = useAppearance();
  const mode = pref === 'system' ? t('Match phone') : pref === 'light' ? t('Light') : t('Dark');
  return `${themes[theme].name} · ${mode}`;
}
