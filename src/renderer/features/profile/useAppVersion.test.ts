// No jsdom and no renderer: `useState` and `useEffect` are replaced by a small slot store so the hook runs as a plain
// function. `mount` is a fresh component instance (empty slots) over the same module, whose cache lives for the run.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[] }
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
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const memo = slot((): { deps?: Deps } => ({}))
      if (memo.deps !== undefined && memo.deps.length === deps.length) return
      state.pending.push(() => {
        memo.deps = deps
        effect()
      })
    }
  }
})

vi.mock('react', () => ({ useState: stand.useState, useEffect: stand.useEffect }))

const getVersion = vi.fn()

/** Imports the module afresh so each test starts with an empty version cache. */
async function load() {
  vi.resetModules()
  const { useAppVersion } = await import('./appVersion')
  return () => {
    stand.state.cursor = 0
    const version = useAppVersion()
    for (const run of stand.state.pending.splice(0)) run()
    return version
  }
}

/** A new component instance: fresh state slots, as when the profile menu opens again. */
function remount(): void {
  stand.state.slots.length = 0
  stand.state.pending.length = 0
}

const flush = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve()
}

beforeEach(() => {
  remount()
  getVersion.mockReset()
  vi.stubGlobal('window', { refract: { app: { getVersion } } })
})

describe('useAppVersion', () => {
  it('fetches_the_version_once_and_later_mounts_reuse_it_without_asking_again', async () => {
    getVersion.mockResolvedValue({ ok: true, value: '0.39.0' })
    const useVersion = await load()

    expect(useVersion()).toBeUndefined()
    await flush()
    expect(useVersion()).toBe('0.39.0')

    remount()
    expect(useVersion()).toBe('0.39.0')
    await flush()
    expect(getVersion).toHaveBeenCalledOnce()
  })

  it('keeps_the_version_for_later_mounts_even_when_the_first_unmounts_before_the_answer', async () => {
    getVersion.mockResolvedValue({ ok: true, value: '0.39.0' })
    const useVersion = await load()

    useVersion()
    remount()
    await flush()

    expect(useVersion()).toBe('0.39.0')
    expect(getVersion).toHaveBeenCalledOnce()
  })

  it('asks_again_on_the_next_mount_after_a_failed_lookup', async () => {
    getVersion.mockResolvedValueOnce({ ok: false, error: { code: 'unknown', message: 'no' } })
    getVersion.mockResolvedValueOnce({ ok: true, value: '0.39.0' })
    const useVersion = await load()

    useVersion()
    await flush()
    expect(useVersion()).toBeUndefined()

    remount()
    useVersion()
    await flush()
    expect(useVersion()).toBe('0.39.0')
    expect(getVersion).toHaveBeenCalledTimes(2)
  })
})
