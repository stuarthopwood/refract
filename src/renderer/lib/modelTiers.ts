// Relative cost tier and per-role recommendation for the Settings > Models dropdown (#2020).
// The tier comes from OMP's reported price; a row OMP prices at zero or omits (OMP reports 0 for
// models it has no price for) falls back to its Copilot premium multiplier, then to a coarse
// provider guess that is labelled as an estimate.
import type { ModelCatalogEntry, ModelRoleId } from '../../shared/model'

export type CostTier = 'low' | 'medium' | 'high' | 'very-high'

export interface ModelTier {
  tier: CostTier
  /** `estimate` means the tier is a guess from the provider or multiplier, not OMP's price. */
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

function tierFromMultiplier(multiplier: number): CostTier {
  if (multiplier <= 0.5) return 'low'
  if (multiplier <= 1) return 'medium'
  return 'high'
}

/** The row's cost tier, or null when neither its price, its multiplier nor its provider says. */
export function modelTier(entry: ModelCatalogEntry): ModelTier | null {
  const { cost, premiumMultiplier } = entry
  if (cost && cost.input + cost.output > 0) return { tier: tierFromPrice(cost.input, cost.output), source: 'price' }
  if (typeof premiumMultiplier === 'number' && premiumMultiplier > 0) {
    return { tier: tierFromMultiplier(premiumMultiplier), source: 'estimate' }
  }
  const fallback = PROVIDER_FALLBACK[entry.provider]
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
 * Reasoning roles need a reasoning model; light roles prefer a non-reasoning one. The lowest
 * known tier wins, and a tie goes to the larger context window (then catalog order).
 */
export function recommendModel(role: ModelRoleId, catalog: readonly ModelCatalogEntry[]): ModelRecommendation | null {
  const roleClass = ROLE_CLASS[role]
  if (!roleClass) return null
  const needsReasoning = roleClass === 'reasoning'
  const tiered = catalog.flatMap((entry) => {
    const tier = modelTier(entry)
    return tier ? [{ entry, tier }] : []
  })
  const preferred = tiered.filter(({ entry }) => entry.reasoning === needsReasoning)
  const pool = preferred.length > 0 ? preferred : needsReasoning ? [] : tiered
  let best: (typeof pool)[number] | undefined
  for (const candidate of pool) {
    if (!best) {
      best = candidate
      continue
    }
    const byTier = TIER_ORDER.indexOf(candidate.tier.tier) - TIER_ORDER.indexOf(best.tier.tier)
    const byContext = (candidate.entry.contextWindow ?? 0) - (best.entry.contextWindow ?? 0)
    if (byTier < 0 || (byTier === 0 && byContext > 0)) best = candidate
  }
  if (!best) return null
  const kind = best.entry.reasoning ? 'reasoning' : 'non-reasoning'
  return {
    selector: best.entry.selector,
    reason: `Cheapest ${kind} model (${tierText(best.tier)}); ${contextText(best.entry.contextWindow)}`
  }
}
