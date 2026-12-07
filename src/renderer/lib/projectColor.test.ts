// The colour picker's starting hex must be a full #RRGGBB, the only form `<input type=color>` accepts.
import { describe, expect, it } from 'vitest'
import { DEFAULT_PICKER_HEX, parseHex } from './projectColor'

describe('DEFAULT_PICKER_HEX', () => {
  it('is a six-digit hex the project colour parser accepts', () => {
    expect(DEFAULT_PICKER_HEX).toMatch(/^#[0-9a-f]{6}$/i)
    expect(parseHex(DEFAULT_PICKER_HEX)).not.toBeNull()
  })
})
