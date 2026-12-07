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
    [3, 4, 'low'],
    [3, 4.01, 'medium'],
    [2, 10, 'medium'],
    [10, 10, 'medium'],
    [10, 10.01, 'high'],
    [4, 20, 'high'],
    [20, 30, 'high'],
    [20, 30.01, 'very-high'],
    [5, 25, 'high'],
  ] as const)('prices %s/%s per million as %s, from the price', (input, output, tier) => {
    expect(modelTier(entry('m', priced(input, output)))).toEqual({ tier, source: 'price' })
  })

  it('falls back to the provider guess when OMP reports a zero price', () => {
    expect(modelTier(entry('old', { provider: 'anthropic', ...priced(0, 0) }))).toEqual({ tier: 'high', source: 'estimate' })
  })

  it('falls back to the provider guess when the row has no cost at all', () => {
    expect(modelTier(entry('bare', { provider: 'ollama' }))).toEqual({ tier: 'low', source: 'estimate' })
  })

  it('prefers the price to the provider guess when both apply', () => {
    expect(modelTier(entry('m', { provider: 'anthropic', ...priced(0.1, 0.5) }))).toEqual({ tier: 'low', source: 'price' })
    expect(modelTier(entry('m', { provider: 'ollama', ...priced(20, 75) }))).toEqual({ tier: 'very-high', source: 'price' })
  })

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])('gives no tier to a provider named %s, which is not a listed provider', (provider) => {
    expect(modelTier(entry('m', { provider }))).toBeNull()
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

  it.each(['smol', 'tiny', 'commit', 'memory'] as const)('recommends the cheapest model for %s, preferring non-reasoning within the tier', (role) => {
    const pick = recommendModel(role, catalog)
    expect(pick?.selector).toBe('github-copilot/cheap-chat')
    expect(pick?.reason).toContain('Cheapest model (Low cost)')
  })

  it('lets a non-reasoning model win a same-tier tie for a light role, but not a cheaper tier', () => {
    const reasoner = entry('reasoner', { ...priced(1, 2), contextWindow: 1_000_000 })
    const chat = entry('chat', { ...priced(1, 2), reasoning: false, contextWindow: 8_000 })
    expect(recommendModel('smol', [reasoner, chat])?.selector).toBe('github-copilot/chat')
    expect(recommendModel('smol', [chat, reasoner])?.selector).toBe('github-copilot/chat')
    const dearChat = entry('dear-chat', { ...priced(10, 40), reasoning: false })
    expect(recommendModel('smol', [dearChat, reasoner])?.selector).toBe('github-copilot/reasoner')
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

  it('breaks a light-role tier tie on the larger context window, wherever it sits in the list', () => {
    const rows = [
      entry('small', { ...priced(1, 2), reasoning: false, contextWindow: 32_000 }),
      entry('large', { ...priced(1, 2), reasoning: false, contextWindow: 128_000 }),
      entry('medium', { ...priced(1, 2), reasoning: false, contextWindow: 64_000 })
    ]
    expect(recommendModel('commit', rows)?.selector).toBe('github-copilot/large')
  })

  it('ranks a row with no reported context window below one that reports it', () => {
    const rows = [entry('silent', { ...priced(1, 2), contextWindow: null }), entry('numbered', { ...priced(1, 2), contextWindow: 8_000 })]
    expect(recommendModel('plan', rows)?.selector).toBe('github-copilot/numbered')
    expect(recommendModel('plan', [...rows].reverse())?.selector).toBe('github-copilot/numbered')
  })

  it('says the context is not reported when the pick has none, and gives the size when it has one', () => {
    expect(recommendModel('plan', [entry('silent', { ...priced(1, 2), contextWindow: null })])?.reason).toContain('context not reported')
    expect(recommendModel('plan', [entry('absent', priced(1, 2))])?.reason).toContain('context not reported')
    expect(recommendModel('plan', [entry('sized', { ...priced(1, 2), contextWindow: 8_000 })])?.reason).toContain('8K context')
  })

  it('still recommends from a catalog whose rows are all unpriced, marking the tier as an estimate', () => {
    const rows = [
      entry('old-a', { provider: 'anthropic', ...priced(0, 0), contextWindow: 100_000 }),
      entry('old-b', { provider: 'ollama', ...priced(0, 0), contextWindow: 8_000 })
    ]
    const pick = recommendModel('slow', rows)
    expect(pick?.selector).toBe('github-copilot/old-b')
    expect(pick?.reason).toContain('Low cost (est.)')
  })

  it('breaks a tier tie in favour of a measured price over an estimate, whatever the context window or order', () => {
    const guessed = entry('guessed', { contextWindow: 1_000_000 })
    const measured = entry('measured', { ...priced(2, 10), contextWindow: 8_000 })
    expect(modelTier(guessed)?.tier).toBe(modelTier(measured)?.tier)
    expect(recommendModel('slow', [guessed, measured])?.selector).toBe('github-copilot/measured')
    expect(recommendModel('slow', [measured, guessed])?.selector).toBe('github-copilot/measured')
  })

  it('still lets a cheaper estimate beat a dearer measured price', () => {
    const guessed = entry('guessed', { provider: 'ollama' })
    const measured = entry('measured', priced(2, 10))
    expect(recommendModel('slow', [measured, guessed])?.selector).toBe('github-copilot/guessed')
  })

  it('gives no recommendation to roles without a rule', () => {
    expect(recommendModel('default', catalog)).toBeNull()
    expect(recommendModel('vision', catalog)).toBeNull()
  })

  // Rows as `omp models --json` reports them for GitHub Copilot: the Haiku models are flagged
  // reasoning, and the GPT-4 family is non-reasoning, some of it with a zero price.
  describe('against Copilot rows shaped like the real catalog', () => {
    const real = [
      entry('claude-haiku-5.5', { ...priced(0.1, 0.5), contextWindow: 228_000 }),
      entry('gpt-4.1', { ...priced(2, 8), reasoning: false, contextWindow: 128_000 }),
      entry('gpt-4o', { ...priced(0, 0), reasoning: false, contextWindow: 128_000 }),
      entry('gpt-5.6-luna-1m', { ...priced(0.4, 1.8), contextWindow: 1_050_000 }),
      entry('claude-opus-5.5', { ...priced(4, 20), contextWindow: 328_000 })
    ]

    it('recommends the cheapest reasoning model for plan, the larger context winning the low tier', () => {
      expect(recommendModel('plan', real)?.selector).toBe('github-copilot/gpt-5.6-luna-1m')
    })

    // #2020 decision (2026-12-02): light roles rank by cost tier first, so the Low-cost reasoning rows beat the Medium-cost gpt-4.1; the larger context picks luna over Haiku.
    it('recommends a Low-cost reasoning-flagged row for commit over a dearer non-reasoning model', () => {
      expect(recommendModel('commit', real)?.selector).toBe('github-copilot/gpt-5.6-luna-1m')
    })
  })
})
