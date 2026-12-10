// No jsdom and no renderer: `useState`, `useRef`, `useCallback` and `useEffect` are replaced by a small slot
// store, so the hook runs as a plain function. `render` is one pass: it reads the slots in call order and runs
// the effects whose dependencies changed (cleaning up the previous run first), as React does after a commit.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpPolicyView } from '../../../shared/mcpPolicy'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[] }
  const same = (a: Deps | undefined, b: Deps) => a !== undefined && a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useState: <T>(initial: T) => {
      const cell = slot(() => ({ value: initial }))
      return [cell.value, (next: T) => void (cell.value = next)] as const
    },
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useCallback: <T>(fn: T, deps: Deps): T => {
      const memo = slot(() => ({ fn, deps }))
      if (!same(memo.deps, deps)) Object.assign(memo, { fn, deps })
      return memo.fn
    },
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const memo = slot((): { deps?: Deps; cleanup?: void | (() => void) } => ({}))
      if (same(memo.deps, deps)) return
      state.pending.push(() => {
        if (typeof memo.cleanup === 'function') memo.cleanup()
        memo.deps = deps
        memo.cleanup = effect()
      })
    }
  }
})

vi.mock('react', () => ({ useState: stand.useState, useRef: stand.useRef, useCallback: stand.useCallback, useEffect: stand.useEffect }))
const notify = vi.hoisted(() => vi.fn())
vi.mock('@/state', () => ({ notify, useSettingsStore: { getState: () => ({ setSettings: vi.fn() }) } }))

import { useMcpPolicy } from './useMcpPolicy'

type Reply = { ok: true; value: McpPolicyView } | { ok: false; error: { message: string } }
const view = (): McpPolicyView => ({ global: {}, projects: [], servers: [] })
const ok: Reply = { ok: true, value: view() }

// The web tsconfig's lib predates Promise.withResolvers, so the executor form is the only one that type-checks.
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

const settings = {
  getMcpPolicy: vi.fn(),
  setMcpPolicy: vi.fn(),
  setMcpProjectPolicy: vi.fn(),
  clearMcpProjectPolicy: vi.fn()
}

function render(repositoryId: string | null) {
  stand.state.cursor = 0
  const controller = useMcpPolicy(repositoryId)
  for (const run of stand.state.pending.splice(0)) run()
  return controller
}

// Every wait here is a promise chain, so draining the microtask queue is enough; no real time passes.
async function flush(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
}

beforeEach(() => {
  stand.state.slots.length = 0
  stand.state.pending.length = 0
  vi.stubGlobal('window', { refract: { settings } })
  for (const fn of Object.values(settings)) fn.mockReset()
  notify.mockClear()
})

describe('useMcpPolicy (#2155)', () => {
  it('loads_the_scope_it_is_given', async () => {
    settings.getMcpPolicy.mockResolvedValue(ok)
    render('repo-a')
    await flush()
    expect(settings.getMcpPolicy).toHaveBeenCalledExactlyOnceWith('repo-a')
    expect(render('repo-a').load.status).toBe('ready')
  })

  it('reloads_the_scope_the_user_is_on_when_a_write_started_in_another_scope_finishes', async () => {
    const write = deferred<{ ok: true; value: null }>()
    const scopeBReply = deferred<Reply>()
    const scopeBReload = deferred<Reply>()
    settings.getMcpPolicy.mockResolvedValueOnce(ok).mockReturnValueOnce(scopeBReply.promise).mockReturnValueOnce(scopeBReload.promise)
    settings.setMcpProjectPolicy.mockReturnValue(write.promise)

    render('repo-a')
    await flush()
    const inA = render('repo-a')
    const writing = inA.setSwitch('github', 'enabled', false)
    expect(render('repo-b').load.status).toBe('loading')

    write.resolve({ ok: true, value: null })
    await flush()
    expect(settings.getMcpPolicy).toHaveBeenLastCalledWith('repo-b')

    scopeBReply.resolve(ok)
    scopeBReload.resolve(ok)
    await writing
    await flush()
    expect(render('repo-b').load.status).toBe('ready')
  })

  it('drops_a_reply_for_a_scope_the_user_has_left', async () => {
    const scopeA = deferred<Reply>()
    settings.getMcpPolicy.mockReturnValueOnce(scopeA.promise).mockResolvedValueOnce({ ok: false, error: { message: 'b failed' } })
    render('repo-a')
    render('repo-b')
    await flush()
    scopeA.resolve(ok)
    await flush()
    expect(render('repo-b').load).toEqual({ status: 'error', message: 'b failed' })
  })

  it('flags_a_retry_in_flight_and_clears_it_with_the_reply', async () => {
    const reply = deferred<Reply>()
    settings.getMcpPolicy.mockResolvedValueOnce({ ok: false, error: { message: 'boom' } }).mockReturnValueOnce(reply.promise)
    render(null)
    await flush()
    const failed = render(null)
    expect(failed.load).toEqual({ status: 'error', message: 'boom' })
    expect(failed.retrying).toBe(false)

    failed.retry()
    expect(render(null).retrying).toBe(true)
    expect(render(null).load.status).toBe('error')

    reply.resolve(ok)
    await flush()
    const after = render(null)
    expect(after.retrying).toBe(false)
    expect(after.load.status).toBe('ready')
  })

  it('resets_a_project_and_reports_whether_the_override_was_removed', async () => {
    settings.getMcpPolicy.mockResolvedValue(ok)
    settings.clearMcpProjectPolicy.mockResolvedValueOnce({ ok: true, value: null }).mockResolvedValueOnce({ ok: false, error: { message: 'locked' } })
    render('repo-a')
    await flush()
    const controller = render('repo-a')
    await expect(controller.reset()).resolves.toBe(true)
    await expect(controller.reset()).resolves.toBe(false)
    expect(notify).toHaveBeenCalledExactlyOnceWith({ message: 'locked' })
  })

  it('does_nothing_when_resetting_the_global_scope', async () => {
    settings.getMcpPolicy.mockResolvedValue(ok)
    render(null)
    await flush()
    await expect(render(null).reset()).resolves.toBe(false)
    expect(settings.clearMcpProjectPolicy).not.toHaveBeenCalled()
  })
})
