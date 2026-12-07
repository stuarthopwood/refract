import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AgentPersonasGroup } from './AgentPersonasGroup'

// The factory is hoisted above the imports, so the shared state lives in `vi.hoisted`.
const state = vi.hoisted(() => ({
  settings: { agentPersonas: true, agentPersonaTone: 'normal' } as { agentPersonas?: boolean; agentPersonaTone?: string },
  setAgentPersonas: vi.fn(),
  setAgentPersonaTone: vi.fn()
}))
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select(state)
}))

const render = () => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AgentPersonasGroup)))

/** The group's own element tree (the store hook is a plain function), to reach the handlers a click or arrow key calls. */
function handlers() {
  const found: { onCheckedChange?: (v: boolean) => void; onChange?: (v: string) => void } = {}
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const element = node as ReactElement<{ onCheckedChange?: (v: boolean) => void; onChange?: (v: string) => void; children?: unknown }>
    if (element.props?.onCheckedChange) found.onCheckedChange = element.props.onCheckedChange
    if (element.props?.onChange) found.onChange = element.props.onChange
    const children = element.props?.children
    for (const child of Array.isArray(children) ? children : [children]) walk(child)
  }
  walk(AgentPersonasGroup())
  return found
}

beforeEach(() => {
  state.settings = { agentPersonas: true, agentPersonaTone: 'normal' }
  state.setAgentPersonas.mockClear()
  state.setAgentPersonaTone.mockClear()
})

describe('Agent personas settings (FR-740, SC-193)', () => {
  it('Given personas are on, Then the switch is checked and Tone offers three enabled choices with the current one selected', () => {
    const html = render()
    expect(html).toMatch(/id="agent-personas-toggle"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="agent-personas-toggle"/)
    expect(html.match(/role="radio"/g)).toHaveLength(3)
    expect(html).toMatch(/id="agent-persona-tone-normal"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="agent-persona-tone-normal"/)
    expect(html).not.toContain('disabled=""')
    expect(html).not.toContain('Turn on Agent personas')
  })

  it('Given a setting that was never saved, Then personas read as on and the tone as Normal', () => {
    state.settings = {}
    const html = render()
    expect(html).toMatch(/id="agent-personas-toggle"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="agent-personas-toggle"/)
    expect(html).toMatch(/id="agent-persona-tone-normal"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="agent-persona-tone-normal"/)
  })

  it('Given personas are off, Then the switch is unchecked and Tone is disabled with a visible reason the radios point at', () => {
    state.settings = { agentPersonas: false, agentPersonaTone: 'silly' }
    const html = render()
    expect(html).toMatch(/id="agent-personas-toggle"[^>]*aria-checked="false"|aria-checked="false"[^>]*id="agent-personas-toggle"/)
    expect(html).toContain('Turn on Agent personas to choose a tone.')
    expect(html).toContain('id="agent-persona-tone-off-note"')
    expect(html).toContain('aria-describedby="agent-persona-tone-description agent-persona-tone-off-note"')
    expect(html.match(/role="radio"[^>]*disabled=""|disabled=""[^>]*role="radio"/g)).toHaveLength(3)
  })

  it('When the switch is turned off, Then the personas setter gets false; and a tone change reaches the tone setter', () => {
    const { onCheckedChange, onChange } = handlers()
    onCheckedChange?.(false)
    onChange?.('silly')
    expect(state.setAgentPersonas).toHaveBeenCalledWith(false)
    expect(state.setAgentPersonaTone).toHaveBeenCalledWith('silly')
  })

  it('Tone is a native radio group, so arrow keys move between its choices', () => {
    const html = render()
    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-orientation="horizontal"')
  })
})
