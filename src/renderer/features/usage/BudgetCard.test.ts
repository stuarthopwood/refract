// The repo has no jsdom, so the markup is rendered to a string. Named `.ts` because vitest only includes `*.test.ts`.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UsageBudget } from '../../../shared/ipc-usage'
import { BudgetCard, providerBudgetLine } from './BudgetCard'

type Provider = UsageBudget['providers'][number]

const provider = (over: Partial<Provider>): Provider => ({ provider: 'litellm', label: 'Key budget', used: 2.6, limit: 10, unit: 'USD', resetsAt: null, ...over })

describe('providerBudgetLine', () => {
  it('shows a USD budget as dollars, not integers', () => {
    expect(providerBudgetLine(provider({}))).toBe('Key budget: $2.60 of $10.00')
  })

  it('accepts a lower-case usd unit', () => {
    expect(providerBudgetLine(provider({ unit: 'usd' }))).toBe('Key budget: $2.60 of $10.00')
  })

  it('shows dollars for a USD budget with no limit', () => {
    expect(providerBudgetLine(provider({ limit: null }))).toBe('Key budget: $2.60 used')
  })

  it('keeps integers and the unit for any other unit', () => {
    expect(providerBudgetLine(provider({ label: 'Requests', used: 12.4, limit: 50, unit: 'requests' }))).toBe('Requests: 12 of 50 requests')
    expect(providerBudgetLine(provider({ label: 'Requests', used: 12.4, limit: null, unit: 'requests' }))).toBe('Requests: 12 requests used')
  })
})

describe('BudgetCard LiteLLM budgets', () => {
  it('renders the key and user budgets as dollars with their reset date', () => {
    const budget: UsageBudget = {
      copilot: null,
      providers: [provider({ resetsAt: Date.UTC(2026, 11, 31, 12) }), provider({ label: 'User budget', used: 41.5, limit: 100 })]
    }
    const html = renderToStaticMarkup(createElement(BudgetCard, { budget, jokes: false }))

    expect(html).toContain('Key budget: $2.60 of $10.00')
    expect(html).toContain('User budget: $41.50 of $100.00')
    expect(html).toContain('Resets ')
  })
})
