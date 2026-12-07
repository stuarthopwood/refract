import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DirectorMcpAllowGroup } from './DirectorMcpAllowGroup'

// The factory is hoisted above the imports, so the store factory cannot be a static import here.
const state = vi.hoisted(() => ({ names: undefined as string[] | undefined }))
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) =>
    select({ settings: { directorMcpAllow: state.names }, setDirectorMcpAllow: vi.fn() })
}))

function render(): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DirectorMcpAllowGroup)))
}

describe('Director MCP allow list (FR-687)', () => {
  it('states when it applies and that Staff are limited too', () => {
    const html = render()
    expect(html).toContain('Applies from the next Director launch')
    expect(html).toContain('Staff are also limited')
  })

  it('Given no list is stored, Then it shows as empty', () => {
    state.names = undefined
    expect(render()).toContain('No MCP tools allowed.')
  })

  it('Given names are stored, Then each shows with a Remove button named after it', () => {
    state.names = ['mcp__a__b', 'mcp__c__d']
    const html = render()
    expect(html).toContain('aria-label="Remove mcp__a__b"')
    expect(html).toContain('aria-label="Remove mcp__c__d"')
  })
})
