import { describe, expect, it } from 'vitest'
import type { ModelCatalogEntry } from '../../shared/model'
import { modelTier, recommendModel, tierText } from './modelTiers'

function entry(id: string, over: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
  return { provider: 'github-copilot', id, selector: `github-copilot/${id}`, name: id, reasoning: true, thinking: null, ...over }
}

const priced = (input: number, output: number) => ({ cost: { input, output } })

describe('modelTier', () => {
  it.each([
    [0.1, 0.5, 'low'],
    [2, 5, 'low'],
    [2, 10, 'medium'],
    [4, 20, 'high'],
    [5, 25, 'high'],
    [20, 75, 'very-high']
  ] as const)('prices %s/%s per million as %s, from the price', (input, output, tier) => {
    expect(modelTier(entry('m', priced(input, output)))).toEqual({ tier, source: 'price' })
  })

  it('falls back to the provider guess when OMP reports a zero price', () => {
    expect(modelTier(entry('old', { provider: 'anthropic', ...priced(0, 0) }))).toEqual({ tier: 'high', source: 'estimate' })
  })

  it('falls back to the provider guess when the row has no cost at all', () => {
    expect(modelTier(entry('bare', { provider: 'ollama' }))).toEqual({ tier: 'low', source: 'estimate' })
  })

  it('prefers the premium multiplier to the provider guess when there is no price', () => {
    expect(modelTier(entry('m', { provider: 'anthropic', premiumMultiplier: 0.33 }))).toEqual({ tier: 'low', source: 'estimate' })
    expect(modelTier(entry('m', { premiumMultiplier: 3 }))).toEqual({ tier: 'high', source: 'estimate' })
  })

  it('gives no tier for an unknown provider without a price', () => {
    expect(modelTier(entry('m', { provider: 'mystery' }))).toBeNull()
  })

  it('marks an estimated tier as an estimate in its text', () => {
    expect(tierText({ tier: 'medium', source: 'estimate' })).toBe('Medium cost (est.)')
    expect(tierText({ tier: 'medium', source: 'price' })).toBe('Medium cost')
  })
})

describe('recommendModel', () => {
  const catalog = [
    entry('big-reasoner', { ...priced(5, 25), contextWindow: 200_000 }),
    entry('cheap-reasoner', { ...priced(0.1, 0.5), contextWindow: 100_000 }),
    entry('cheap-reasoner-1m', { ...priced(0.5, 2.5), contextWindow: 1_000_000 }),
    entry('cheap-chat', { ...priced(0.2, 0.8), reasoning: false, contextWindow: 64_000 }),
    entry('dear-chat', { ...priced(10, 40), reasoning: false, contextWindow: 128_000 })
  ]

  it.each(['slow', 'plan', 'advisor', 'task'] as const)('recommends a reasoning model for %s, breaking the low-tier tie on context', (role) => {
    const pick = recommendModel(role, catalog)
    expect(pick?.selector).toBe('github-copilot/cheap-reasoner-1m')
    expect(pick?.reason).toContain('reasoning')
    expect(pick?.reason).toContain('Low cost')
    expect(pick?.reason).toContain('1,000K context')
  })

  it.each(['smol', 'tiny', 'commit', 'memory'] as const)('recommends the cheapest non-reasoning model for %s', (role) => {
    const pick = recommendModel(role, catalog)
    expect(pick?.selector).toBe('github-copilot/cheap-chat')
    expect(pick?.reason).toContain('non-reasoning')
  })

  it('never picks a non-reasoning model for a reasoning role, however cheap', () => {
    const onlyChat = catalog.filter((e) => !e.reasoning)
    expect(recommendModel('plan', onlyChat)).toBeNull()
  })

  it('falls back to a reasoning model for a light role when no non-reasoning model exists', () => {
    const onlyReasoners = catalog.filter((e) => e.reasoning)
    expect(recommendModel('tiny', onlyReasoners)?.selector).toBe('github-copilot/cheap-reasoner-1m')
  })

  it('skips rows with no tier', () => {
    const rows = [entry('mystery', { provider: 'mystery' }), entry('known', priced(2, 10))]
    expect(recommendModel('slow', rows)?.selector).toBe('github-copilot/known')
  })

  it('keeps the earlier row when tier and context window tie', () => {
    const rows = [entry('a', priced(1, 2)), entry('b', priced(1, 2))]
    expect(recommendModel('slow', rows)?.selector).toBe('github-copilot/a')
  })

  it('gives no recommendation to roles without a rule', () => {
    expect(recommendModel('default', catalog)).toBeNull()
    expect(recommendModel('vision', catalog)).toBeNull()
  })
})
