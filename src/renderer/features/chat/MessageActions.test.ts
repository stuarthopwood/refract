// The automatic Conversation tree read behind the message actions (`useAutoConversationTree`): no request while a prompt
// is in flight, exactly one once it settles (FR-936). Hooks are a small slot store, as in useSelectedConversationTree.test.ts.
import type * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[], dirty: false }
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  const sameDeps = (a: Deps | undefined, b: Deps) => a !== undefined && a.length === b.length && a.every((dep, i) => Object.is(dep, b[i]))
  return {
    state,
    useState: <T>(initial: T) => {
      const cell = slot(() => ({ value: initial }))
      const set = (next: T) => {
        cell.value = next
        state.dirty = true
      }
      return [cell.value, set] as const
    },
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const memo = slot((): { deps?: Deps; cleanup?: () => void } => ({}))
      if (sameDeps(memo.deps, deps)) return
      memo.deps = deps
      state.pending.push(() => {
        memo.cleanup?.()
        const cleanup = effect()
        memo.cleanup = typeof cleanup === 'function' ? cleanup : undefined
      })
    }
  }
})

vi.mock('react', async (importOriginal) => ({ ...(await importOriginal<typeof React>()), useState: stand.useState, useEffect: stand.useEffect }))

import type { ConversationTree } from '../../../shared/model'
import { useAutoConversationTree } from './useAutoConversationTree'

const treeValue = { currentLeafId: 'e1', entries: [] } as unknown as ConversationTree
const tree = vi.fn()
const base = { sessionId: 's1', armed: true, idle: true, held: false, settled: [] as unknown[] }

function render(overrides: Partial<typeof base> = {}): ConversationTree | null {
  for (let pass = 0; pass < 8; pass++) {
    stand.state.cursor = 0
    stand.state.dirty = false
    const view = useAutoConversationTree({ ...base, ...overrides })
    for (const run of stand.state.pending.splice(0)) run()
    if (!stand.state.dirty) return view
  }
  throw new Error('the hook did not settle')
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.pending.length = 0
  tree.mockReset()
  tree.mockResolvedValue({ ok: true, value: treeValue })
  vi.stubGlobal('window', { refract: { conversations: { tree } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Given a prompt in flight', () => {
  it('When the tree is due, Then no request is made until the prompt settles, and then exactly one', async () => {
    render({ held: true })
    await flush()
    expect(tree).not.toHaveBeenCalled()

    render({ held: false })
    await flush()
    render({ held: false })

    expect(tree).toHaveBeenCalledExactlyOnceWith('s1')
    expect(render({ held: false })).toBe(treeValue)
  })

  it('When a read was already running as the prompt went out, Then its answer is dropped', async () => {
    render()
    render({ held: true })
    await flush()

    expect(render({ held: true })).toBeNull()
  })
})

describe('Given nothing in flight', () => {
  it.each([
    ['no row was touched', { armed: false }],
    ['the agent is working', { idle: false }]
  ])('When %s, Then the tree is not read', async (_label, overrides) => {
    render(overrides)
    await flush()

    expect(tree).not.toHaveBeenCalled()
  })

  it('When the read fails, Then the tree is empty and nothing throws', async () => {
    tree.mockResolvedValue({ ok: false, error: { code: 'internal', message: 'boom' } })
    render()
    await flush()

    expect(render()).toBeNull()
  })
})
