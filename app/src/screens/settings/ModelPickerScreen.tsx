// Settings › Assistant › Model: a short list of recommended models, then every
// OpenRouter model that can use tools, with search and filters. Each model
// shows what a typical question costs on it, in place of per-token prices.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import {
  formatQuestionCost,
  loadCatalog,
  recommend,
  TYPICAL_QUESTION,
  type Catalog,
  type CatalogModel,
  type Tier,
} from '../../assistant/models';
import { updateSettings, useAssistantSettings } from '../../assistant/settings';
import { Icon } from '../../ui/icons';
import { Banner, Chip, Empty, Header, Loading, Screen, Section, cx } from '../../ui/kit';

type PriceFilter = 'any' | 'cent' | 'nickel';

export function ModelPickerScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const settings = useAssistantSettings();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [price, setPrice] = useState<PriceFilter>('any');
  const [noData, setNoData] = useState(settings.zdr);

  useEffect(() => {
    let cancelled = false;
    loadCatalog()
      .then(c => !cancelled && setCatalog(c))
      .catch(e => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  const tierLabel: Record<Tier, string> = {
    thrifty: t('Light and cheap'),
    balanced: t('Balanced'),
    capable: t('Most capable'),
  };
  const tierHint: Record<Tier, string> = {
    thrifty: t('Good for quick lookups and categorizing.'),
    balanced: t('Good for most questions and multi-step changes.'),
    capable: t('Best for tricky questions; costs more.'),
  };

  const recommended = useMemo(() => (catalog ? recommend(catalog.models, settings.zdr) : []), [catalog, settings.zdr]);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return catalog.models.filter(m => {
      if (noData && catalog.zdrKnown && !m.zdr) return false;
      if (price === 'cent' && m.perQuestion >= 0.01) return false;
      if (price === 'nickel' && m.perQuestion >= 0.05) return false;
      const text = `${m.name} ${m.id}`.toLowerCase();
      return words.every(w => text.includes(w));
    });
  }, [catalog, noData, price, search]);

  const choose = (m: CatalogModel) => {
    updateSettings({ model: m.id });
    navigate(-1);
  };

  const cost = (m: CatalogModel) =>
    m.perQuestion === 0 ? t('Free, with OpenRouter’s limits') : t('About {{cost}} a question', { cost: formatQuestionCost(m.perQuestion) });

  const row = (m: CatalogModel, subtitle: string, testId: string) => {
    const selected = m.id === settings.model;
    return (
      <button
        key={m.id}
        type="button"
        className={cx('s-model-row', selected && 's-model-row-selected')}
        onClick={() => choose(m)}
        aria-pressed={selected}
        data-testid={testId}
        data-model={m.id}
      >
        <span className="s-model-text">
          <span className="s-model-name">{m.name}</span>
          <span className="s-model-sub">{subtitle}</span>
        </span>
        <span className="s-model-right">
          {m.zdr && (
            <span className="s-model-tag" title={t('A provider that keeps no data serves it')}>
              {t('No data kept')}
            </span>
          )}
          {selected && <Icon name="check" size={18} />}
        </span>
      </button>
    );
  };

  return (
    <Screen testId="model-picker" header={<Header back backLabel={t('Assistant')} title={t('Model')} />}>
      <div className="s-form">
        <p className="s-hint">
          {t(
            'The assistant looks things up with tools, so only models that can use tools are listed. A typical question reads about {{read}} words and writes about {{write}}; the cost shown is for that, paid to OpenRouter.',
            {
              read: Math.round((TYPICAL_QUESTION.promptTokens * 0.75) / 1000) * 1000,
              write: Math.round((TYPICAL_QUESTION.completionTokens * 0.75) / 100) * 100,
            },
          )}
        </p>
      </div>

      {error ? (
        <div className="s-form">
          <Banner tone="flare" icon="alert">
            {error}
          </Banner>
        </div>
      ) : !catalog ? (
        <Loading />
      ) : (
        <>
          {recommended.length > 0 && (
            <Section title={t('Recommended')}>
              <div className="s-model-list" data-testid="model-recommended">
                {recommended.map(m => row(m, `${tierLabel[m.tier!]} · ${cost(m)}. ${tierHint[m.tier!]}`, 'model-recommended-row'))}
              </div>
              {settings.zdr && (
                <p className="s-hint s-model-note">{t('Only models a provider can run without keeping your data are recommended, as your privacy setting asks.')}</p>
              )}
            </Section>
          )}

          <Section title={t('All models')}>
            <label className="s-search s-model-search">
              <Icon name="search" size={16} />
              <input
                type="search"
                aria-label={t('Search models')}
                placeholder={t('Search models')}
                value={search}
                onChange={e => setSearch(e.target.value)}
                data-testid="model-search"
              />
            </label>
            <div className="s-chips" role="group" aria-label={t('Filters')}>
              {catalog.zdrKnown && (
                <Chip active={noData} onClick={() => setNoData(v => !v)} icon="check">
                  {t('No data kept')}
                </Chip>
              )}
              <Chip active={price === 'cent'} onClick={() => setPrice(p => (p === 'cent' ? 'any' : 'cent'))}>
                {t('Under 1¢ a question')}
              </Chip>
              <Chip active={price === 'nickel'} onClick={() => setPrice(p => (p === 'nickel' ? 'any' : 'nickel'))}>
                {t('Under 5¢ a question')}
              </Chip>
            </div>
            {filtered.length === 0 ? (
              <Empty icon="search" title={t('No models match')}>
                {t('Try fewer words or turn off a filter.')}
              </Empty>
            ) : (
              <div className="s-model-list" data-testid="model-all">
                {filtered.map(m =>
                  row(
                    m,
                    `${cost(m)} · ${t('{{count}}K context', { count: Math.round(m.context / 1000) })} · ${m.id}`,
                    'model-row',
                  ),
                )}
              </div>
            )}
          </Section>
        </>
      )}
    </Screen>
  );
}
