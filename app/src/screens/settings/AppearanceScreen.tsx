// Settings › Appearance: pick a theme and light or dark. Saved on this phone
// only, so each person sharing a budget keeps their own look.
import { useTranslation } from 'react-i18next';

import { setAppearance, useAppearance } from '../../theme/appearance';
import { themeIds, themes } from '../../theme/themes';
import type { ModePref, ThemeId } from '../../theme/themes';
import { Icon } from '../../ui/icons';
import { Header, Label, Money, Screen, Section, Segmented, cx, toneFor } from '../../ui/kit';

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

// A few budget rows drawn the way the Budget tab draws them, so a look can be
// judged without leaving this screen. The numbers are made up; the colours,
// type and amounts' format are the budget's own and change as a look is picked.
const SAMPLE = [
  { name: 'Groceries', budgeted: 40000, spent: 31760, balance: 8240 },
  { name: 'Eating out', budgeted: 12000, spent: 13250, balance: -1250 },
];

function BudgetSample() {
  const { t } = useTranslation();
  return (
    <div className="s-look-sample" role="group" aria-label={t('Sample budget')} data-testid="appearance-sample">
      <div className="s-totals">
        <div className="s-totals-main">
          <Label>{t('To budget')}</Label>
          <Money value={21500} tone="volt" />
        </div>
        <div className="s-totals-side">
          <span>
            {t('Budgeted')} <Money value={52000} />
          </span>
          <span>
            {t('Spent')} <Money value={45010} />
          </span>
        </div>
      </div>
      <div className="s-group">
        <span className="s-group-toggle">
          <Icon name="chevronDown" size={12} />
          <span className="s-group-name">{t('Everyday')}</span>
          <Money value={6990} className={`t-${toneFor(6990)}`} />
        </span>
      </div>
      {SAMPLE.map(row => (
        <div key={row.name} className="s-cat" data-testid={`sample-${row.balance < 0 ? 'over' : 'under'}`}>
          <span className="s-cat-main">
            <span className="s-cat-name">{t(row.name)}</span>
            <span className="s-cat-sub">
              <span>
                <Money value={row.budgeted} /> {t('budgeted')}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <Money value={row.spent} /> {t('spent')}
              </span>
            </span>
          </span>
          <span className={cx('s-balance', `t-${toneFor(row.balance)}`)}>
            <Money value={row.balance} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function AppearanceScreen() {
  const { t } = useTranslation();
  const { theme, pref } = useAppearance();

  return (
    <Screen testId="appearance-screen" header={<Header back backLabel={t('Settings')} title={t('Appearance')} />}>
      <BudgetSample />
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
