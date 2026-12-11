import { describe, expect, it } from 'vitest'
import { neighbourSessionId } from '@/lib/focus'
import { handOffFocusAfterRemoval, handsOffFocusOnRemoval, removalFocusTarget, rowHeldFocus, type RemovalFocusEnv } from './sessionRemovalFocus'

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

describe('rowHeldFocus', () => {
  const inside = (...held: Element[]) => ({ contains: (node: Element) => held.includes(node) }) as unknown as Element
  const openButton = { id: 'open-b' } as unknown as Element
  const menuTrigger = { id: 'menu-b' } as unknown as Element
  const elsewhere = { id: 'search' } as unknown as Element
  const row = inside(openButton, menuTrigger)

  it('Given the open button holds focus at unmount, Then focus is about to be stranded', () => {
    expect(rowHeldFocus(openButton, row)).toBe(true)
  })

  it('Given the kebab menu trigger inside the row holds focus (a delete from the menu), Then focus is about to be stranded', () => {
    expect(rowHeldFocus(menuTrigger, row)).toBe(true)
  })

  it('Given focus is outside the row, Then the row leaves it alone', () => {
    expect(rowHeldFocus(elsewhere, row)).toBe(false)
  })

  it('Given nothing is focused, or the row is gone, Then the row leaves focus alone', () => {
    expect(rowHeldFocus(null, row)).toBe(false)
    expect(rowHeldFocus(openButton, null)).toBe(false)
    expect(rowHeldFocus(null, null)).toBe(false)
  })
})

describe('handsOffFocusOnRemoval', () => {
  it('Given a sidebar tree row, Then a removal hands focus on', () => {
    expect(handsOffFocusOnRemoval('list')).toBe(true)
    expect(handsOffFocusOnRemoval(undefined)).toBe(true)
  })

  it('Given a Manage sessions table row, Then no sidebar hand-off happens', () => {
    expect(handsOffFocusOnRemoval('table')).toBe(false)
  })
})

// `present` is the set of Session rows still in the DOM when the frame runs: the removed Session's own row is not among them.
function setup(overrides: Partial<RemovalFocusEnv> = {}, present: readonly string[] = ['a', 'c']) {
  const calls: string[] = []
  const frames: Array<() => void> = []
  let ids: string[] = ['a', 'b', 'c']
  const env: RemovalFocusEnv = {
    openIds: () => ids,
    focusStranded: () => true,
    focusSession: (id) => {
      calls.push(`session:${id}`)
      return present.includes(id)
    },
    focusList: () => void calls.push('list'),
    nextFrame: (run) => void frames.push(run),
    ...overrides
  }
  return { env, calls, frames, setIds: (next: string[]) => void (ids = next) }
}

describe('handOffFocusAfterRemoval', () => {
  it('Given a Session deleted or archived under its open popover, Then its gone row is skipped and the neighbour read before it left is focused', () => {
    const { env, calls, frames, setIds } = setup()
    handOffFocusAfterRemoval('b', env)
    setIds(['a', 'c'])
    expect(calls).toEqual([])
    frames[0]!()
    expect(calls).toEqual(['session:b', 'session:c'])
  })

  it('Given the removed Session own row is still connected (a plain id change), Then it keeps focus ahead of the neighbour', () => {
    const { env, calls, frames } = setup({}, ['a', 'b', 'c'])
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(calls).toEqual(['session:b'])
  })

  it('Given focus is no longer stranded when the frame runs, Then the user focus is left alone', () => {
    const { env, calls, frames } = setup({ focusStranded: () => false })
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(calls).toEqual([])
  })

  it('Given neither the own row nor the neighbour can take focus, Then the Session list does', () => {
    const { env, calls, frames } = setup({}, [])
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(calls).toEqual(['session:b', 'session:c', 'list'])
  })

  it('Given the removed Session was the only row, Then the Session list takes focus without trying a neighbour', () => {
    const { env, calls, frames } = setup({ openIds: () => ['b'] }, [])
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(calls).toEqual(['session:b', 'list'])
  })

  it('Given a hand-off, Then it asks for exactly one frame and never reschedules itself', () => {
    const { env, frames } = setup({ focusStranded: () => true }, [])
    handOffFocusAfterRemoval('b', env)
    frames[0]!()
    expect(frames).toHaveLength(1)
  })
})
