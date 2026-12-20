// The model picker's catalog: OpenRouter's models that can use tools, what a
// typical question costs on each, which can run with zero data retention, and
// a short list of recommended models picked from them.
//
// The recommendations are worked out from OpenRouter's live list rather than
// written down here, so they keep up as models come and go: established
// makers only, the newest general model of each maker in three price bands,
// and only models whose providers keep no data when that setting is on.
import { errorMessage, openRouter } from './openrouter';
import { getSettings, updateSettings } from './settings';

/** A typical question: a few steps, each sending the instructions, the tools and what was found so far. */
export const TYPICAL_QUESTION = { promptTokens: 24_000, completionTokens: 1_600 };

export type Tier = 'thrifty' | 'balanced' | 'capable';

export type CatalogModel = {
  id: string;
  name: string;
  maker: string;
  /** US dollars per million tokens. */
  promptPrice: number;
  completionPrice: number;
  context: number;
  created: number;
  /** About what one typical question costs, in US dollars. */
  perQuestion: number;
  /** Whether a provider that keeps no data serves it with tools. Null when unknown. */
  zdr: boolean | null;
  tier: Tier | null;
};

/** Makers whose models are known for dependable tool use. */
export const TRUSTED_MAKERS = [
  'anthropic',
  'openai',
  'google',
  'deepseek',
  'qwen',
  'mistralai',
  'x-ai',
  'moonshotai',
  'z-ai',
  'minimax',
];

// Special-purpose or not-yet-settled models that make poor everyday assistants.
const SPECIALTY =
  /(embed|tts|transcribe|image|banana|vision|-vl\b|-vl-|coder|codex|cyber|legal|medical|math|preview|experimental|guard|safety|audio|realtime|search|research|online)/i;

/** Price bands per typical question, in US dollars: from, and below. */
export const TIERS: Record<Tier, [number, number]> = {
  thrifty: [0, 0.01],
  balanced: [0.01, 0.06],
  capable: [0.06, 0.4],
};

export function perQuestion(promptPrice: number, completionPrice: number) {
  return (TYPICAL_QUESTION.promptTokens * promptPrice + TYPICAL_QUESTION.completionTokens * completionPrice) / 1e6;
}

export function tierFor(cost: number): Tier | null {
  for (const tier of Object.keys(TIERS) as Tier[]) {
    const [from, below] = TIERS[tier];
    if (cost >= from && cost < below) return tier;
  }
  return null;
}

export type RawModel = {
  id?: string;
  name?: string;
  created?: number;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
};

export type RawEndpoint = { model_id?: string; supported_parameters?: string[] };

/** Builds the catalog from OpenRouter's answers. Exported for tests. */
export function buildCatalog(models: RawModel[], zdrEndpoints: RawEndpoint[] | null): CatalogModel[] {
  const zdrIds = zdrEndpoints
    ? new Set(
        zdrEndpoints
          .filter(e => typeof e.model_id === 'string' && (e.supported_parameters ?? []).includes('tools'))
          .map(e => e.model_id!),
      )
    : null;
  return (
    models
      .filter(m => typeof m.id === 'string')
      // Variants such as :free, :batch or :tee repeat a model under other terms.
      .filter(m => !m.id!.includes(':'))
      .map(m => {
        const promptPrice = Number(m.pricing?.prompt ?? 0) * 1e6;
        const completionPrice = Number(m.pricing?.completion ?? 0) * 1e6;
        const cost = perQuestion(promptPrice, completionPrice);
        return {
          id: m.id!,
          name: m.name ?? m.id!,
          maker: m.id!.split('/')[0],
          promptPrice,
          completionPrice,
          context: m.context_length ?? 0,
          created: m.created ?? 0,
          perQuestion: cost,
          zdr: zdrIds ? zdrIds.has(m.id!) : null,
          tier: tierFor(cost),
        };
      })
      .filter(m => Number.isFinite(m.perQuestion) && m.promptPrice >= 0 && m.completionPrice >= 0)
      .sort((a, b) => a.perQuestion - b.perQuestion || a.name.localeCompare(b.name))
  );
}

/**
 * Up to two recommended models in each price band: the newest general model
 * from each established maker, from different makers, with room for a
 * budget's worth of context, and with no data kept when `needZdr`.
 */
export function recommend(catalog: CatalogModel[], needZdr: boolean): CatalogModel[] {
  const picks: CatalogModel[] = [];
  for (const tier of Object.keys(TIERS) as Tier[]) {
    const candidates = catalog
      .filter(m => m.tier === tier)
      .filter(m => TRUSTED_MAKERS.includes(m.maker))
      .filter(m => m.perQuestion > 0)
      .filter(m => !SPECIALTY.test(m.id) && !SPECIALTY.test(m.name))
      .filter(m => m.context >= 64_000)
      .filter(m => !needZdr || m.zdr !== false)
      .sort((a, b) => b.created - a.created);
    const makers = new Set<string>();
    for (const m of candidates) {
      if (makers.has(m.maker)) continue;
      makers.add(m.maker);
      picks.push(m);
      if (makers.size === 2) break;
    }
  }
  return picks;
}

export type Catalog = { models: CatalogModel[]; zdrKnown: boolean };

/** OpenRouter's tool-using models, with what each costs a question and whether it can keep no data. */
export async function loadCatalog(): Promise<Catalog> {
  const [models, zdr] = await Promise.all([
    openRouter('/models?supported_parameters=tools', { method: 'GET' }),
    openRouter('/endpoints/zdr', { method: 'GET' }).catch(() => null),
  ]);
  if (models.status !== 200) throw new Error(errorMessage(models));
  const list = ((models.body as { data?: unknown[] } | null)?.data ?? []) as RawModel[];
  const endpoints =
    zdr && zdr.status === 200 ? (((zdr.body as { data?: unknown[] } | null)?.data ?? null) as RawEndpoint[] | null) : null;
  return { models: buildCatalog(list, endpoints), zdrKnown: endpoints !== null };
}

/** One typical question's cost as a short amount: "0.4¢" or "$0.03". */
export function formatQuestionCost(dollars: number) {
  if (dollars < 0.01) return `${(dollars * 100).toFixed(dollars < 0.001 ? 2 : 1)}¢`;
  return `$${dollars.toFixed(2)}`;
}

/**
 * The model the assistant starts with, so picking one is optional: the
 * newest recommended model in the lowest price band that has one, keeping no
 * data when `needZdr`. Null when nothing fits.
 */
export function defaultModel(catalog: CatalogModel[], needZdr: boolean): CatalogModel | null {
  return recommend(catalog, needZdr)[0] ?? null;
}

let choosing: Promise<string | null> | null = null;

/**
 * Sets the recommended model when none is picked yet, and returns the model
 * in use. Pass a catalog already loaded to skip loading it again.
 */
export function ensureModel(catalog?: CatalogModel[]): Promise<string | null> {
  const current = getSettings();
  if (current.model) return Promise.resolve(current.model);
  if (!choosing) {
    choosing = (async () => {
      const models = catalog ?? (await loadCatalog()).models;
      const settings = getSettings();
      if (settings.model) return settings.model;
      const pick = defaultModel(models, settings.zdr);
      if (pick) updateSettings({ model: pick.id });
      return pick?.id ?? null;
    })().finally(() => {
      choosing = null;
    });
  }
  return choosing;
}
