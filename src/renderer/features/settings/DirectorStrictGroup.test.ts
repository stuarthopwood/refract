import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DirectorStrictGroup } from './DirectorStrictGroup'

// The factory is hoisted above the imports, so the store factory cannot be a static import here.
const state = vi.hoisted(() => ({ strict: false }))
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) =>
    select({ settings: { directorStrict: state.strict }, setDirectorStrict: vi.fn() })
}))

function render(): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DirectorStrictGroup)))
}

describe('Strict Director switch (FR-685)', () => {
  it('states when the setting applies', () => {
    expect(render()).toContain('Applies from the next Director launch')
  })

  it('Given Strict is off, Then the switch is unchecked', () => {
    state.strict = false
    expect(render()).toMatch(/id="director-strict-toggle"[^>]*aria-checked="false"|aria-checked="false"[^>]*id="director-strict-toggle"/)
  })

  it('Given Strict is on, Then the switch is checked', () => {
    state.strict = true
    expect(render()).toMatch(/id="director-strict-toggle"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="director-strict-toggle"/)
  })
})
