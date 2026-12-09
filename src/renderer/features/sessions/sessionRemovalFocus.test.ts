import { describe, expect, it } from 'vitest'
import { neighbourSessionId } from '@/lib/focus'
import { handOffFocusAfterRemoval, removalFocusTarget, type RemovalFocusEnv } from './sessionRemovalFocus'

describe('neighbourSessionId', () => {
  it('Given a Session with rows after it, Then the next row is the neighbour', () => {
    expect(neighbourSessionId(['a', 'b', 'c'], 'b')).toBe('c')
  })

  it('Given the last Session, Then the previous row is the neighbour', () => {
    expect(neighbourSessionId(['a', 'b', 'c'], 'c')).toBe('b')
  })

  it('Given the only Session, or one that is not listed, Then there is no neighbour', () => {
    expect(neighbourSessionId(['a'], 'a')).toBeNull()
    expect(neighbourSessionId(['a', 'b'], 'gone')).toBeNull()
  })
})

describe('removalFocusTarget', () => {
  it('Given a removed Session with rows after and before it, Then focus goes to the next one, not the previous', () => {
    expect(removalFocusTarget(['a', 'b', 'c'], 'b')).toEqual({ kind: 'session', sessionId: 'c' })
  })

  it('Given the removed Session is last, Then focus goes to the previous one', () => {
    expect(removalFocusTarget(['a', 'b'], 'b')).toEqual({ kind: 'session', sessionId: 'a' })
  })

  it('Given the removed Session was the only row, Then focus goes to the Session list', () => {
    expect(removalFocusTarget(['a'], 'a')).toEqual({ kind: 'list' })
  })
})

function setup(overrides: Partial<RemovalFocusEnv> = {}) {
  const calls: string[] = []
  const frames: Array<() => void> = []
  let ids: string[] = ['a', 'b', 'c']
  const env: RemovalFocusEnv = {
    openIds: () => ids,
    focusStranded: () => true,
    focusSession: (id) => {
      calls.push(`session:${id}`)
      return true
    },
    focusList: () => void calls.push('list'),
    nextFrame: (run) => void frames.push(run),
    ...overrides
  }
  return { env, calls, frames, setIds: (next: string[]) => void (ids = next) }
}

describe('handOffFocusAfterRemoval', () => {
  it('Given a Session deleted or archived under its open popover, Then the neighbour read before the row left is focused after it is gone', () => {
    const { env, calls, frames, setIds } = setup()
    handOffFocusAfterRemoval('b', env)
    setIds(['a', 'c'])
    expect(calls).toEqual([])
    frames[0]!()
    expect(calls).toEqual(['session:c'])
  })

  it('Given focus is no longer stranded when the frame runs, Then the user focus is left alone', () => {
    const { env, calls, frames } = setup({ focusStranded: () => false })
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(calls).toEqual([])
  })

  it('Given the neighbour cannot take focus, Then the Session list does', () => {
    const { env, calls, frames } = setup({
      focusSession: (id) => {
        calls.push(`session:${id}`)
        return false
      }
    })
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(calls).toEqual(['session:c', 'list'])
  })

  it('Given the removed Session was the only row, Then the Session list takes focus without trying a row', () => {
    const { env, calls, frames } = setup({ openIds: () => ['a'] })
    handOffFocusAfterRemoval('a', env)
    frames[0]!()
    expect(calls).toEqual(['list'])
  })

  it('Given a hand-off, Then it asks for exactly one frame and never reschedules itself', () => {
    const { env, frames } = setup({ focusStranded: () => true, focusSession: () => false })
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(frames).toHaveLength(1)
  })
})
