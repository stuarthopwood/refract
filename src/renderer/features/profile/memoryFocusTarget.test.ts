import { describe, expect, it } from 'vitest'
import { pickMemoryFocusTarget } from './memoryFocusTarget'

const connected = { isConnected: true, name: 'connected' }
const otherConnected = { isConnected: true, name: 'other' }
const detached = { isConnected: false, name: 'detached' }

describe('pickMemoryFocusTarget', () => {
  it('prefers Triage when it is connected', () => {
    expect(pickMemoryFocusTarget({ triage: connected, dismiss: otherConnected })).toBe(connected)
  })

  it('falls back to dismiss when Triage is hidden or detached', () => {
    expect(pickMemoryFocusTarget({ triage: null, dismiss: otherConnected })).toBe(otherConnected)
    expect(pickMemoryFocusTarget({ triage: detached, dismiss: otherConnected })).toBe(otherConnected)
  })

  it('is null when neither control is connected', () => {
    expect(pickMemoryFocusTarget({ triage: null, dismiss: null })).toBeNull()
    expect(pickMemoryFocusTarget({ triage: detached, dismiss: detached })).toBeNull()
  })
})
