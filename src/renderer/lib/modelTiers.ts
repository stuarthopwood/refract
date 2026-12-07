// Relative cost tier and per-role recommendation for the Settings > Models dropdown (#2020).
// The tier comes from OMP's reported price; a row OMP prices at zero or omits (OMP reports 0 for
// models it has no price for) falls back to a coarse provider guess that is labelled as an estimate.
import type { ModelCatalogEntry, ModelRoleId } from '../../shared/model'

export type CostTier = 'low' | 'medium' | 'high' | 'very-high'

export interface ModelTier {
  tier: CostTier
  /** `estimate` means the tier is a guess from the provider, not OMP's price. */
  source: 'price' | 'estimate'
}

export const COST_TIER_LABEL: Record<CostTier, string> = {
  low: 'Low cost',
  medium: 'Medium cost',
  high: 'High cost',
  'very-high': 'Very high cost'
}

const TIER_ORDER: readonly CostTier[] = ['low', 'medium', 'high', 'very-high']

// Upper bounds on input + output USD per million tokens, so a model that is cheap to read but dear to write still lands higher.
const PRICE_BOUNDS: ReadonlyArray<readonly [number, CostTier]> = [
  [7, 'low'],
  [20, 'medium'],
  [50, 'high']
]

// Only providers whose whole catalog sits in one band; anything else gets no tier rather than a wrong one.
const PROVIDER_FALLBACK: Readonly<Record<string, CostTier>> = {
  anthropic: 'high',
  openai: 'high',
  'github-copilot': 'medium',
  google: 'medium',
  ollama: 'low',
  lmstudio: 'low'
}

function tierFromPrice(input: number, output: number): CostTier {
  const price = input + output
  for (const [bound, tier] of PRICE_BOUNDS) if (price <= bound) return tier
  return 'very-high'
}

/** The row's cost tier, or null when neither its price nor its provider says. */
export function modelTier(entry: ModelCatalogEntry): ModelTier | null {
  const { cost } = entry
  if (cost && cost.input + cost.output > 0) return { tier: tierFromPrice(cost.input, cost.output), source: 'price' }
  // Own keys only: a provider named `constructor` or `__proto__` must not resolve to an inherited value.
  const fallback = Object.hasOwn(PROVIDER_FALLBACK, entry.provider) ? PROVIDER_FALLBACK[entry.provider] : undefined
  return fallback ? { tier: fallback, source: 'estimate' } : null
}

/** "Medium cost", with "(est.)" when the tier is a guess. */
export function tierText({ tier, source }: ModelTier): string {
  return source === 'estimate' ? `${COST_TIER_LABEL[tier]} (est.)` : COST_TIER_LABEL[tier]
}

// Roles outside this table (default, vision, widget and the kind roles) get no recommendation.
const ROLE_CLASS: Partial<Record<ModelRoleId, 'reasoning' | 'light'>> = {
  slow: 'reasoning',
  plan: 'reasoning',
  advisor: 'reasoning',
  task: 'reasoning',
  smol: 'light',
  tiny: 'light',
  commit: 'light',
  memory: 'light'
}

export interface ModelRecommendation {
  selector: string
  reason: string
}

function contextText(contextWindow: number | null | undefined): string {
  return typeof contextWindow === 'number' && contextWindow > 0
    ? `${Math.round(contextWindow / 1000).toLocaleString('en-US')}K context`
    : 'context not reported'
}

/**
 * The model to suggest for a role, or null when the role has no rule or nothing qualifies.
 * Reasoning roles need a reasoning model. The lowest known tier wins for every role; a light
 * role then prefers a non-reasoning model, and a tie goes to a measured price over an estimate,
 * then the larger context window (then catalog order).
 */
export function recommendModel(role: ModelRoleId, catalog: readonly ModelCatalogEntry[]): ModelRecommendation | null {
  const roleClass = ROLE_CLASS[role]
  if (!roleClass) return null
  const needsReasoning = roleClass === 'reasoning'
  const tiered = catalog.flatMap((entry) => {
    const tier = modelTier(entry)
    return tier ? [{ entry, tier }] : []
  })
  const pool = needsReasoning ? tiered.filter(({ entry }) => entry.reasoning) : tiered
  let best: (typeof pool)[number] | undefined
  for (const candidate of pool) {
    if (!best) {
      best = candidate
      continue
    }
    const byTier = TIER_ORDER.indexOf(candidate.tier.tier) - TIER_ORDER.indexOf(best.tier.tier)
    const byKind = needsReasoning ? 0 : Number(!candidate.entry.reasoning) - Number(!best.entry.reasoning)
    const byMeasured = Number(candidate.tier.source === 'price') - Number(best.tier.source === 'price')
    const byContext = (candidate.entry.contextWindow ?? 0) - (best.entry.contextWindow ?? 0)
    const better =
      byTier !== 0 ? byTier < 0 : byKind !== 0 ? byKind > 0 : byMeasured !== 0 ? byMeasured > 0 : byContext > 0
    if (better) best = candidate
  }
  if (!best) return null
  const subject = needsReasoning ? 'Cheapest reasoning model' : 'Cheapest model'
  return {
    selector: best.entry.selector,
    reason: `${subject} (${tierText(best.tier)}); ${contextText(best.entry.contextWindow)}`
  }
}
