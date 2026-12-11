// The repo has no jsdom, and Radix portals the open list, so a static render never reaches the items.
// The shared Select is swapped for plain elements: the picker's own item markup is what runs here.
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ModelCatalogEntry, ModelRoleId } from '../../../shared/model'
import { markupText } from './markupText'
import { RoleModelPicker } from './RoleModelPicker'

vi.mock('@/components/ui/select', () => {
  const part = (tag: string, role?: string) => (props: { children?: React.ReactNode; value?: string; [key: string]: unknown }) => {
    const { children, value, ...rest } = props
    return React.createElement(tag, { ...(role ? { role } : {}), ...(value ? { 'data-value': value } : {}), ...rest }, children)
  }
  return {
    Select: part('div'),
    SelectTrigger: part('button'),
    SelectValue: part('span'),
    SelectContent: part('div', 'listbox'),
    SelectItem: part('div', 'option')
  }
})

const row = (id: string, over: Partial<ModelCatalogEntry>): ModelCatalogEntry => ({
  provider: 'github-copilot',
  id,
  selector: `github-copilot/${id}`,
  name: id,
  reasoning: false,
  thinking: null,
  ...over
})

const CATALOG: ModelCatalogEntry[] = [
  row('Dear', { cost: { input: 5, output: 25 } }),
  row('Cheap', { cost: { input: 0.2, output: 0.8 }, contextWindow: 64_000 }),
  row('Legacy', { cost: { input: 0, output: 0 } }),
  row('Mystery', { provider: 'mystery' })
]

function render(role: ModelRoleId, catalog: ModelCatalogEntry[] = CATALOG, label = 'Role'): string {
  return renderToStaticMarkup(
    React.createElement(RoleModelPicker, {
      role,
      label,
      selectId: 'role-select',
      currentValue: undefined,
      catalog,
      displayCatalog: catalog,
      isChat: true,
      selectedProvider: 'github-copilot',
      isPending: false,
      hasError: false,
      unsetLabel: 'Inherit',
      onCommit: () => {},
      onBusy: () => {}
    })
  )
}

/** The markup of each option, keyed by its model id (the selector after the provider). */
function options(html: string): Record<string, string> {
  const found = [...html.matchAll(/<div role="option" data-value="(?:github-copilot\/)?([^"]+)"[^>]*>(.*?)<\/div>/g)]
  return Object.fromEntries(found.map((m) => [m[1] ?? '', m[0]]))
}

describe('RoleModelPicker option cost tier and recommendation (#2020)', () => {
  const html = render('smol')
  const byName = options(html)

  it('shows each priced model its tier as text, and marks an unpriced one as an estimate', () => {
    expect(markupText(byName.Dear!)).toContain('High cost')
    expect(markupText(byName.Cheap!)).toContain('Low cost')
    expect(markupText(byName.Legacy!)).toContain('Medium cost (est.)')
  })

  it('shows no tier on a model with no price and no known provider', () => {
    expect(markupText(byName.Mystery!)).toBe('Mystery')
  })

  it('marks only the recommended model, with the Recommended text and its reason', () => {
    expect(markupText(byName.Cheap!)).toContain('Recommended')
    expect(markupText(byName.Cheap!)).toContain('Cheapest model (Low cost); 64K context')
    for (const other of ['Dear', 'Legacy', 'Mystery']) expect(markupText(byName[other]!)).not.toContain('Recommended')
  })

  it('points the recommended option at its reason text, and no other option at anything', () => {
    expect(byName.Cheap).toContain('aria-describedby="role-select-recommended-reason"')
    expect(html).toContain('id="role-select-recommended-reason"')
    expect(html.match(/aria-describedby=/g)).toHaveLength(1)
  })

  it('marks nothing for a role with no recommendation rule, but still shows tiers', () => {
    const plain = render('default')
    expect(plain).not.toContain('Recommended')
    expect(plain).not.toContain('role-select-recommended-reason')
    expect(markupText(plain)).toContain('Low cost')
  })

  it('lists the recommended model right after the unset option, so a long catalog does not bury it', () => {
    // The real Copilot catalog has 63 rows in name order and the visible part of the list is ~13.
    const filler = Array.from({ length: 40 }, (_, i) => row(`m${String(i).padStart(2, '0')}`, { cost: { input: 5, output: 25 }, reasoning: true }))
    const last = row('zz-cheap-reasoner', { cost: { input: 0.1, output: 0.5 }, reasoning: true, contextWindow: 228_000 })
    const ids = [...render('plan', [...filler, last]).matchAll(/<div role="option" data-value="([^"]+)"/g)].map((m) => m[1])
    expect(ids.slice(0, 3)).toEqual(['__inherited__', 'github-copilot/zz-cheap-reasoner', 'github-copilot/m00'])
    expect(ids).toHaveLength(42)
  })
})

describe('RoleModelPicker trigger name', () => {
  it('names the trigger after the role label and says "model" once, so the Advisor reads "Change Advisor model"', () => {
    expect(render('advisor', CATALOG, 'Advisor')).toContain('aria-label="Change Advisor model"')
    expect(render('slow', CATALOG, 'Slow')).toContain('aria-label="Change Slow model"')
  })
})
