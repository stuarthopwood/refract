import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AgentChip, agentChipTitle, type ChipAgent } from './AgentChip'

const render = (agent: ChipAgent) => renderToStaticMarkup(createElement(AgentChip, { agent }))

describe('AgentChip', () => {
  it('names the agent as quiet monospace text, capped at 40% of the row, with no border and no repeated tick', () => {
    const html = render({ displayName: 'Reviewer', role: 'smol', status: 'running' })
    expect(html).toContain('Reviewer')
    expect(html).toContain('max-w-[40%]')
    expect(html).toContain('truncate')
    expect(html).toContain('font-code')
    expect(html).not.toContain('<svg')
    expect(html).not.toMatch(/\bborder\b/)
  })

  it('puts the full name, role and status in the title', () => {
    expect(agentChipTitle({ displayName: 'Reviewer', role: 'smol', status: 'failed' })).toBe('Reviewer \u00b7 smol \u00b7 Failed')
    expect(render({ displayName: 'Reviewer', role: 'smol', status: 'failed' })).toContain('title="Reviewer · smol · Failed"')
  })

  it('omits a missing role with no empty gap', () => {
    expect(agentChipTitle({ displayName: 'Solo', status: 'finished' })).toBe('Solo \u00b7 Finished')
  })

  it('names a persona with its title and the OMP id in the title, and draws only the display name', () => {
    const agent: ChipAgent = { displayName: 'Priya Shah', title: 'Test lead', ompId: 'Flake2668', status: 'running' }
    expect(agentChipTitle(agent)).toBe('Priya Shah, Test lead (OMP id: Flake2668) \u00b7 Running')
    expect(render(agent)).toContain('>Priya Shah<')
  })
})
