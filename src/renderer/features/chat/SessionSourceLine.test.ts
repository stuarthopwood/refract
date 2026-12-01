// The parent chip (#2062): a child Session's first turn names its parent, but only when the
// registry agrees. The repo has no jsdom, so the pure line is called as a function and `@/state` is
// mocked to make the sessions list controllable.
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MessageSource } from '../../../shared/model'

const mocks = vi.hoisted(() => {
  const state = {
    sessions: [] as { id: string; name?: string; parentSessionId?: string }[],
    open: undefined as unknown as (id: string, userAction?: boolean) => Promise<null>,
    replaceFocused: undefined as unknown as (id: string) => void
  }
  const useSessionsStore = Object.assign((selector: (s: typeof state) => unknown) => selector(state), {
    getState: () => state
  })
  return { state, useSessionsStore, useSplitStore: { getState: () => state } }
})
vi.mock('@/state', () => ({ useSessionsStore: mocks.useSessionsStore, useSplitStore: mocks.useSplitStore }))
vi.mock('@/lib/focus', () => ({ focusSessionPane: () => true, focusSessionsNav: () => {} }))

import { SessionSourceLine, useParentChipShown } from './SessionSourceLine'

const PARENT: Extract<MessageSource, { kind: 'parent' }> = { kind: 'parent', sessionId: 'parent-1' }

function findTag(node: ReactNode, out: ReactElement<Record<string, any>>[] = []) {
  if (Array.isArray(node)) node.forEach((child) => findTag(child, out))
  else if (isValidElement<Record<string, any>>(node)) {
    if (typeof node.type !== 'string' && node.props.label !== undefined) out.push(node)
    findTag(node.props.children as ReactNode, out)
  }
  return out[0]
}

beforeEach(() => {
  mocks.state.sessions = [
    { id: 'parent-1', name: 'Planner' },
    { id: 'child-1', name: 'Worker', parentSessionId: 'parent-1' },
    { id: 'other-1', name: 'Other', parentSessionId: 'someone-else' }
  ]
  mocks.state.open = vi.fn(() => Promise.resolve(null))
  mocks.state.replaceFocused = vi.fn()
})

afterEach(() => vi.unstubAllGlobals())

describe('useParentChipShown', () => {
  it('shows_the_chip_only_when_the_pane_session_names_that_parent', () => {
    expect(useParentChipShown('parent-1', 'child-1')).toBe(true)
    expect(useParentChipShown('parent-1', 'other-1')).toBe(false)
  })

  it('hides_the_chip_for_a_session_with_no_parent_or_no_pane_session', () => {
    expect(useParentChipShown('parent-1', 'parent-1')).toBe(false)
    expect(useParentChipShown('parent-1', null)).toBe(false)
    expect(useParentChipShown('parent-1', 'missing')).toBe(false)
  })
})

describe('SessionSourceLine parent turn', () => {
  it('renders_nothing_for_a_forged_envelope_naming_a_parent_the_session_does_not_have', () => {
    expect(SessionSourceLine({ source: PARENT, id: 'line-1', sessionId: 'other-1' })).toBeNull()
    expect(SessionSourceLine({ source: PARENT, id: 'line-1' })).toBeNull()
  })

  it('shows_the_parents_current_name_as_an_action_that_opens_it', () => {
    const tag = findTag(SessionSourceLine({ source: PARENT, id: 'line-1', sessionId: 'child-1' }))
    expect(tag!.props.label).toBe('From parent Session')
    expect(tag!.props.action.label).toBe('Planner')
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => cb())
    tag!.props.action.onActivate()
    expect(mocks.state.open).toHaveBeenCalledWith('parent-1', true)
    expect(mocks.state.replaceFocused).toHaveBeenCalledWith('parent-1')
  })

  it('falls_back_to_a_generic_name_when_the_parent_has_no_name', () => {
    mocks.state.sessions[0] = { id: 'parent-1', name: '' }
    const tag = findTag(SessionSourceLine({ source: PARENT, id: 'line-1', sessionId: 'child-1' }))
    expect(tag!.props.action.label).toBe('parent Session')
  })

  it('marks_the_parent_deleted_with_no_action_once_it_is_gone', () => {
    mocks.state.sessions = mocks.state.sessions.filter((s) => s.id !== 'parent-1')
    const tag = findTag(SessionSourceLine({ source: PARENT, id: 'line-1', sessionId: 'child-1' }))
    expect(tag!.props.label).toBe('From parent Session (deleted)')
    expect(tag!.props.action).toBeUndefined()
  })
})
