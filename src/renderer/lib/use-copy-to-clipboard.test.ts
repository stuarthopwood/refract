// No jsdom and no renderer: `useState`, `useRef`, `useCallback` and `useEffect` are replaced by a small slot
// store, so the hook (and the live-region hook it composes) runs as a plain function. `render` is one pass: it
// reads the slots in call order and runs the effects whose dependencies changed, as React does after a commit.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  type Deps = readonly unknown[]
  type Effect = { deps?: Deps; cleanup?: void | (() => void) }
  const state = { slots: [] as unknown[], cursor: 0, pending: [] as (() => void)[], effects: [] as Effect[] }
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
      const memo = slot((): Effect => {
        const created: Effect = {}
        state.effects.push(created)
        return created
      })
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
vi.mock('@/state', () => ({ notify }))
const copyText = vi.hoisted(() => vi.fn())
vi.mock('./copy-text', () => ({ copyText }))

import type { CopyOutcome } from './copy-text'
import { useCopyToClipboard } from './use-copy-to-clipboard'

const COPIED: CopyOutcome = { kind: 'copied' }
const failure = { code: 'clipboard-failed', message: 'Clipboard refused' } as const

function render() {
  stand.state.cursor = 0
  const view = useCopyToClipboard('Version copied')
  for (const run of stand.state.pending.splice(0)) run()
  return view
}

/** Runs every effect cleanup, as React does when the component unmounts. */
function unmount(): void {
  for (const effect of stand.state.effects) if (typeof effect.cleanup === 'function') effect.cleanup()
}

/** Lets the live region's "clear, then set on the next tick" step land. */
const settle = () => vi.advanceTimersByTime(0)

beforeEach(() => {
  vi.useFakeTimers()
  stand.state.slots.length = 0
  stand.state.pending.length = 0
  stand.state.effects.length = 0
  // The hook reads the timers through `window`; point them at the fake clock installed just above.
  vi.stubGlobal('window', {
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    clearTimeout: (id: number | undefined) => clearTimeout(id)
  })
  copyText.mockReset()
  notify.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useCopyToClipboard', () => {
  it('flashes_copied_and_announces_politely_then_clears_the_flash_after_1500ms', async () => {
    copyText.mockResolvedValue(COPIED)
    await render().copy({ getText: () => '0.39.0' })
    settle()

    const done = render()
    expect(copyText).toHaveBeenCalledExactlyOnceWith('0.39.0')
    expect(done.copied).toBe(true)
    expect(done.polite).toBe('Version copied')
    expect(done.assertive).toBe('')

    vi.advanceTimersByTime(1499)
    expect(render().copied).toBe(true)
    vi.advanceTimersByTime(1)
    expect(render().copied).toBe(false)
  })

  it('clears_the_polite_announcement_after_the_live_region_delay', async () => {
    copyText.mockResolvedValue(COPIED)
    await render().copy({ getText: () => '0.39.0' })
    settle()
    expect(render().polite).toBe('Version copied')

    vi.advanceTimersByTime(6000)
    expect(render().polite).toBe('')
  })

  it('restarts_the_flash_when_copied_again_before_it_clears', async () => {
    copyText.mockResolvedValue(COPIED)
    await render().copy({ getText: () => 'a' })
    vi.advanceTimersByTime(1000)
    await render().copy({ getText: () => 'a' })

    vi.advanceTimersByTime(1000)
    expect(render().copied).toBe(true)
    vi.advanceTimersByTime(500)
    expect(render().copied).toBe(false)
  })

  it('announces_assertively_and_notifies_when_the_write_fails', async () => {
    copyText.mockResolvedValue({ kind: 'failed', error: failure })
    await render().copy({ getText: () => 'x' })
    settle()

    const done = render()
    expect(done.copied).toBe(false)
    expect(done.polite).toBe('')
    expect(done.assertive).toBe('Could not copy')
    expect(notify).toHaveBeenCalledExactlyOnceWith(failure)
  })

  it('a_failure_after_a_success_drops_the_copied_flash_and_the_success_announcement', async () => {
    copyText.mockResolvedValueOnce(COPIED).mockResolvedValueOnce({ kind: 'failed', error: failure })
    await render().copy({ getText: () => 'x' })
    settle()
    await render().copy({ getText: () => 'x' })
    settle()

    const done = render()
    expect(done.copied).toBe(false)
    expect(done.polite).toBe('')
    expect(done.assertive).toBe('Could not copy')
  })

  it('notifies_that_there_is_nothing_to_copy_without_an_assertive_announcement', async () => {
    copyText.mockResolvedValue({ kind: 'nothing' })
    await render().copy({ getText: () => '\u200b' })
    settle()

    const done = render()
    expect(done.copied).toBe(false)
    expect(done.assertive).toBe('')
    expect(done.polite).toBe('')
    expect(notify).toHaveBeenCalledExactlyOnceWith({
      code: 'clipboard-failed',
      message: 'Nothing to copy: this block only contains hidden characters'
    })
  })

  it('copies_an_empty_string_when_the_source_has_no_getText', async () => {
    copyText.mockResolvedValue(COPIED)
    await render().copy({})
    expect(copyText).toHaveBeenCalledExactlyOnceWith('')
  })

  it('lets_the_caller_own_the_write_and_flashes_copied_when_it_reports_success', async () => {
    const onCopy = vi.fn().mockResolvedValue(true)
    await render().copy({ onCopy })
    settle()

    const done = render()
    expect(onCopy).toHaveBeenCalledOnce()
    expect(copyText).not.toHaveBeenCalled()
    expect(done.copied).toBe(true)
    expect(done.polite).toBe('Version copied')
  })

  it('takes_the_failure_path_when_the_callers_write_reports_false', async () => {
    await render().copy({ onCopy: vi.fn().mockResolvedValue(false) })
    settle()

    const done = render()
    expect(copyText).not.toHaveBeenCalled()
    expect(done.copied).toBe(false)
    expect(done.polite).toBe('')
    expect(done.assertive).toBe('Could not copy')
  })

  it('changes_no_state_and_starts_no_timer_when_a_copy_finishes_after_unmount', async () => {
    let finish!: (outcome: CopyOutcome) => void
    copyText.mockReturnValue(new Promise<CopyOutcome>((done) => (finish = done)))
    const pending = render().copy({ getText: () => 'x' })
    unmount()
    finish(COPIED)
    await pending
    expect(vi.getTimerCount()).toBe(0)

    const after = render()
    expect(after.copied).toBe(false)
    expect(after.polite).toBe('')
    expect(after.assertive).toBe('')
  })

  it('changes_no_state_when_the_callers_write_finishes_after_unmount', async () => {
    let finish!: (ok: boolean) => void
    const pending = render().copy({ onCopy: () => new Promise<boolean>((done) => (finish = done)) })
    unmount()
    finish(false)
    await pending
    expect(vi.getTimerCount()).toBe(0)

    expect(render().assertive).toBe('')
  })

  it('does_not_announce_a_failure_after_unmount', async () => {
    let finish!: (outcome: CopyOutcome) => void
    copyText.mockReturnValue(new Promise<CopyOutcome>((done) => (finish = done)))
    const pending = render().copy({ getText: () => 'x' })
    unmount()
    finish({ kind: 'failed', error: failure })
    await pending

    expect(notify).not.toHaveBeenCalled()
    expect(render().assertive).toBe('')
  })

  it('clears_the_pending_flash_timer_on_unmount', async () => {
    copyText.mockResolvedValue(COPIED)
    await render().copy({ getText: () => 'x' })
    settle()
    unmount()
    vi.advanceTimersByTime(10_000)
    expect(vi.getTimerCount()).toBe(0)
  })
})
