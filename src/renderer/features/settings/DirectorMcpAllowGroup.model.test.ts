import { describe, expect, it } from 'vitest'
import { mcpToolNameError } from './DirectorMcpAllowGroup.model'

describe('mcpToolNameError (FR-687)', () => {
  it('accepts an exact MCP tool name', () => {
    expect(mcpToolNameError('mcp__server__tool')).toBeNull()
  })

  it('refuses a name without the mcp__ prefix and shows the expected shape', () => {
    expect(mcpToolNameError('read')).toMatch(/starts with mcp__/)
    expect(mcpToolNameError('MCP__server__tool')).not.toBeNull()
  })

  it('refuses a name over 256 characters but accepts exactly 256', () => {
    expect(mcpToolNameError(`mcp__${'a'.repeat(251)}`)).toBeNull()
    expect(mcpToolNameError(`mcp__${'a'.repeat(252)}`)).toMatch(/256/)
  })
})
