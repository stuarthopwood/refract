import { describe, expect, it } from 'vitest'
import type { SessionStatus } from '../../../shared/model'
import { agentOrbAnimates, agentOrbState, type AgentOrbState } from './agentOrbState'

const state = (status: SessionStatus, thinking = false, turnError = false) => agentOrbState({ status, thinking, turnError })

describe('agentOrbState', () => {
  it('reads idle for an idle Session with a quiet transcript', () => {
    expect(state('idle')).toBe('idle')
  })

  it('reads working while a turn runs, and thinking when the latest item is a thought', () => {
    expect(state('working')).toBe('working')
    expect(state('working', true)).toBe('thinking')
  })

  it('reads waiting when the Session needs the user', () => {
    expect(state('needs-you')).toBe('waiting')
  })

  it('reads error when an idle Session ends on a turn error', () => {
    expect(state('idle', false, true)).toBe('error')
  })

  it('reads idle for a stopped Session, whatever the transcript ends with', () => {
    expect(state('stopped')).toBe('idle')
    expect(state('stopped', true, true)).toBe('idle')
  })

  it('lets a running turn or a question outrank a stale error', () => {
    expect(state('working', false, true)).toBe('working')
    expect(state('working', true, true)).toBe('thinking')
    expect(state('needs-you', false, true)).toBe('waiting')
  })

  it('does not treat a thought outside a running turn as thinking', () => {
    expect(state('idle', true)).toBe('idle')
    expect(state('needs-you', true)).toBe('waiting')
  })
})

describe('agentOrbAnimates', () => {
  it('moves only while a turn runs', () => {
    const moving: AgentOrbState[] = ['thinking', 'working']
    for (const orb of ['idle', 'thinking', 'working', 'waiting', 'error'] as const) {
      expect(agentOrbAnimates(orb)).toBe(moving.includes(orb))
    }
  })
})
