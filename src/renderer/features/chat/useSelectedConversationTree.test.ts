// No jsdom and no renderer: the hooks the loader uses are replaced by a small slot store so it runs as a plain function.
// `render` is one settled pass (read the slots in call order, run the effects whose dependencies changed, repeat while a
// setter dirtied state), so the tests drive the real hook against a mocked `window.refract.conversations`.
import type * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[], cleanups: [] as (() => void)[], dirty: false }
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
      const set = (next: T | ((current: T) => T)) => {
        cell.value = typeof next === 'function' ? (next as (current: T) => T)(cell.value) : next
        state.dirty = true
      }
      return [cell.value, set] as const
    },
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useCallback: <T>(fn: T, deps: Deps) => {
      const memo = slot((): { deps?: Deps; fn?: T } => ({}))
      if (!sameDeps(memo.deps, deps)) {
        memo.deps = deps
        memo.fn = fn
      }
      return memo.fn as T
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

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: stand.useState,
  useRef: stand.useRef,
  useCallback: stand.useCallback,
  useEffect: stand.useEffect
}))

import type { ConversationInfo, ConversationTree } from '../../../shared/model'
import type { IpcError, Result } from '../../../shared/ipc'
import { NO_AGENT_TREE_MESSAGE } from './conversationTree'
import { useSelectedConversationTree, type SelectedConversationTree } from './useSelectedConversationTree'

const WINDOWS_FILE = 'C:\\Users\\x\\.omp\\agent\\sessions\\repo\\2026-12-08T10-00-00-000Z_abc.jsonl'
const POSIX_FILE = '/home/x/.omp/agent/sessions/repo/2026-12-08T10-00-00-000Z_abc.jsonl'
const BASENAME = '2026-12-08T10-00-00-000Z_abc.jsonl'

const treeValue = (id: string): ConversationTree => ({ currentLeafId: id, entries: [] }) as unknown as ConversationTree
const failure = (code: string, message = 'boom'): Result<ConversationTree> => ({ ok: false, error: { code, message } as IpcError })
const success = (id: string): Result<ConversationTree> => ({ ok: true, value: treeValue(id) })
const conversation = (file: string, isCurrent: boolean): ConversationInfo => ({ file, isCurrent }) as unknown as ConversationInfo

const api = { tree: vi.fn(), treeOf: vi.fn() }

function render(sessionId: string, selected: ConversationInfo | null): SelectedConversationTree {
  for (let pass = 0; pass < 8; pass++) {
    stand.state.cursor = 0
    stand.state.dirty = false
    const view = useSelectedConversationTree(sessionId, selected)
    for (const run of stand.state.pending.splice(0)) run()
    if (!stand.state.dirty) return view
  }
  throw new Error('the hook did not settle')
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

/** Resolves the settled view after the in-flight reads finish. */
async function settle(sessionId: string, selected: ConversationInfo | null): Promise<SelectedConversationTree> {
  render(sessionId, selected)
  await flush()
  return render(sessionId, selected)
}

/** A read the test settles by hand, to finish it after the selection moved on. */
function deferred() {
  let resolve: (result: Result<ConversationTree>) => void = () => undefined
  const promise = new Promise<Result<ConversationTree>>((done) => (resolve = done))
  return { promise, resolve }
}

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.pending.length = 0
  api.tree.mockReset()
  api.treeOf.mockReset()
  vi.stubGlobal('window', { refract: { conversations: api } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useSelectedConversationTree', () => {
  it.each([
    ['a Windows full path', WINDOWS_FILE],
    ['a POSIX full path', POSIX_FILE]
  ])('reads a non-current Conversation by the file name only, from %s', async (_label, file) => {
    api.treeOf.mockResolvedValue(success('other'))

    const view = await settle('s1', conversation(file, false))

    expect(api.treeOf).toHaveBeenCalledExactlyOnceWith('s1', BASENAME)
    expect(api.tree).not.toHaveBeenCalled()
    expect(view.tree).toEqual(treeValue('other'))
  })

  it('reads the current Conversation live and does not touch its file', async () => {
    api.tree.mockResolvedValue(success('live'))

    const view = await settle('s1', conversation(WINDOWS_FILE, true))

    expect(api.tree).toHaveBeenCalledExactlyOnceWith('s1')
    expect(api.treeOf).not.toHaveBeenCalled()
    expect(view.tree).toEqual(treeValue('live'))
  })

  it.each([
    ['a Windows full path', WINDOWS_FILE],
    ['a POSIX full path', POSIX_FILE]
  ])('falls back to the current file by name when the agent is not running, from %s', async (_label, file) => {
    api.tree.mockResolvedValue(failure('agent-not-running'))
    api.treeOf.mockResolvedValue(success('from-file'))

    const view = await settle('s1', conversation(file, true))

    expect(api.treeOf).toHaveBeenCalledExactlyOnceWith('s1', BASENAME)
    expect(view.tree).toEqual(treeValue('from-file'))
    expect(view.error).toBeNull()
    expect(view.loading).toBe(false)
  })

  it('shows the file read failure when the fallback also fails', async () => {
    api.tree.mockResolvedValue(failure('agent-not-running'))
    api.treeOf.mockResolvedValue(failure('not-found', 'No such Conversation file.'))

    const view = await settle('s1', conversation(WINDOWS_FILE, true))

    expect(view.tree).toBeNull()
    expect(view.error).toBe('No such Conversation file.')
  })

  it('surfaces another live-read error without falling back to the file', async () => {
    api.tree.mockResolvedValue(failure('internal', 'the agent crashed'))

    const view = await settle('s1', conversation(WINDOWS_FILE, true))

    expect(api.treeOf).not.toHaveBeenCalled()
    expect(view.tree).toBeNull()
    expect(view.error).toBe('the agent crashed')
  })

  it('does not fall back for a non-current Conversation whose file read says agent-not-running', async () => {
    api.treeOf.mockResolvedValue(failure('agent-not-running'))

    const view = await settle('s1', conversation(POSIX_FILE, false))

    expect(api.treeOf).toHaveBeenCalledOnce()
    expect(view.error).toBe(NO_AGENT_TREE_MESSAGE)
  })

  it('drops the answer of an earlier selection once the selection moved on', async () => {
    const firstRead = deferred()
    api.treeOf.mockReturnValueOnce(firstRead.promise)
    api.treeOf.mockResolvedValueOnce(success('second'))
    const second = conversation(WINDOWS_FILE.replace('abc', 'def'), false)

    render('s1', conversation(POSIX_FILE, false))
    render('s1', second)
    await flush()
    firstRead.resolve(success('first'))
    await flush()
    const view = render('s1', second)

    expect(view.tree).toEqual(treeValue('second'))
    expect(view.loading).toBe(false)
  })

  it('drops a failure of an earlier selection once the selection moved on', async () => {
    const firstRead = deferred()
    api.treeOf.mockReturnValueOnce(firstRead.promise)
    api.treeOf.mockResolvedValueOnce(success('second'))
    const second = conversation(WINDOWS_FILE.replace('abc', 'def'), false)

    render('s1', conversation(POSIX_FILE, false))
    render('s1', second)
    await flush()
    firstRead.resolve(failure('internal', 'stale failure'))
    await flush()
    const view = render('s1', second)

    expect(view.error).toBeNull()
    expect(view.tree).toEqual(treeValue('second'))
  })

  it('reads nothing and clears the tree when nothing is selected', async () => {
    const view = await settle('s1', null)

    expect(api.tree).not.toHaveBeenCalled()
    expect(api.treeOf).not.toHaveBeenCalled()
    expect(view).toMatchObject({ tree: null, loading: false, error: null })
  })
})
