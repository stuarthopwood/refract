// #2155: a settings row without the MCP policy reads as no policy; a stored one is returned as is.
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, mcpPolicyOf } from './settings-store'

describe('mcpPolicyOf (#2155)', () => {
  it('reads a missing field as no policy', () => {
    expect(DEFAULT_SETTINGS.mcpPolicy).toBeUndefined()
    expect(mcpPolicyOf(DEFAULT_SETTINGS)).toEqual({})
  })

  it('returns the stored global default', () => {
    const mcpPolicy = { github: { enabled: false }, docs: { instructions: false } }
    expect(mcpPolicyOf({ ...DEFAULT_SETTINGS, mcpPolicy })).toEqual(mcpPolicy)
  })
})
