import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UseManagersGroup } from './UseManagersGroup'

// The factory is hoisted above the imports, so the store factory cannot be a static import here.
const state = vi.hoisted(() => ({ settings: {} as { useManagers?: boolean } }))
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select({ settings: state.settings, setUseManagers: vi.fn() })
}))

function render(): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(UseManagersGroup)))
}

describe('Use Managers switch (#2673)', () => {
  it('states what the setting does', () => {
    expect(render()).toContain('Lets the Director start Manager Sessions for separate lanes')
  })

  it('Given no stored value, Then the switch is on (on by default)', () => {
    state.settings = {}
    expect(render()).toMatch(/id="use-managers-toggle"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="use-managers-toggle"/)
  })

  it('Given Use Managers is off, Then the switch is unchecked', () => {
    state.settings = { useManagers: false }
    expect(render()).toMatch(/id="use-managers-toggle"[^>]*aria-checked="false"|aria-checked="false"[^>]*id="use-managers-toggle"/)
  })
})
