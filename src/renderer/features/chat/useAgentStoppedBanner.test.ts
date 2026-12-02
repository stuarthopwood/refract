import { describe, expect, it, vi } from 'vitest'

// The hook's store, toast and focus imports touch `window` at load; the entry builder under test needs none of them.
vi.mock('sonner', () => ({ toast: { success: () => {} } }))
vi.mock('@/lib/focus', () => ({ focusSessionPane: () => {} }))
vi.mock('@/state', () => ({ useSessionsStore: () => undefined, useSettingsStore: () => undefined, useSplitStore: () => undefined }))

import { agentStoppedEntry } from './useAgentStoppedBanner'

const live = { allowed: true, stopped: true, enabled: true, deleting: false, sessionName: 'Auth work' }

describe('agentStoppedEntry', () => {
  it('builds the warning region entry for a stopped Session', () => {
    expect(agentStoppedEntry(live, () => {}, () => {})).toMatchObject({
      id: 'agent-stopped',
      severity: 'warning',
      title: 'Agent stopped',
      role: 'region',
      label: 'Agent stopped: Auth work',
      slot: 'agent-stopped-bar'
    })
  })

  it('leads with a ghost Start agent, then the secondary text action, each named for the Session', () => {
    const actions = agentStoppedEntry(live, () => {}, () => {})?.actions
    expect(actions?.map((a) => [a.label, a.variant, a.ariaLabel])).toEqual([
      ['Start agent', 'ghost', 'Start agent for Auth work'],
      ["Don't show again", 'text', "Don't show again, Auth work"]
    ])
  })

  it.each([
    ['not allowed', { allowed: false }],
    ['not stopped', { stopped: false }],
    ['switched off in Settings', { enabled: false }],
    ['being deleted', { deleting: true }]
  ])('has no entry when %s', (_name, override) => {
    expect(agentStoppedEntry({ ...live, ...override }, () => {}, () => {})).toBeNull()
  })

  it('runs the matching callback from each button', () => {
    const onStart = vi.fn()
    const onHide = vi.fn()
    const actions = agentStoppedEntry(live, onStart, onHide)?.actions
    actions?.[0]?.onClick()
    expect(onStart).toHaveBeenCalledOnce()
    expect(onHide).not.toHaveBeenCalled()
    actions?.[1]?.onClick()
    expect(onHide).toHaveBeenCalledOnce()
  })
})
