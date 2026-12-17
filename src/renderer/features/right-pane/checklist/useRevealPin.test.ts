// The repo has no DOM harness, so React's hooks are swapped for a tiny runtime (state slots, effects that re-run only when their deps change) and the hook is called as a function, as MergeDialogReopen.test.ts does.
import type * as React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChecklistView } from '../../../../shared/checklistView'
import { useRevealPin, type RevealPin } from './useRevealPin'

const runtime = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: readonly unknown[]; current?: unknown }
  const state = { slots: [] as Slot[], index: 0, pending: [] as Array<() => void>, dirty: false }
  const slot = (): Slot => (state.slots[state.index++] ??= {})
  return {
    state,
    useState(initial: unknown) {
      const own = slot()
      if (!('value' in own)) own.value = initial
      return [
        own.value,
        (next: unknown) => {
          if (Object.is(next, own.value)) return
          own.value = next
          state.dirty = true
        }
      ]
    },
    useRef(initial: unknown) {
      const own = slot()
      if (!('current' in own)) own.current = initial
      return own
    },
    useEffect(effect: () => void, deps: readonly unknown[]) {
      const own = slot()
      const changed = own.deps === undefined || deps.some((dep, i) => !Object.is(dep, own.deps?.[i]))
      own.deps = deps
      if (changed) state.pending.push(effect)
    },
    useCallback: (fn: unknown) => fn
  }
})

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: runtime.useState,
  useRef: runtime.useRef,
  useEffect: runtime.useEffect,
  useCallback: runtime.useCallback
}))

/** One render of the hook against the persisted slots, then its effects, repeated until settled. */
function render(view: ChecklistView, showCompleted: boolean, checklistId = 'c1'): RevealPin {
  for (;;) {
    runtime.state.index = 0
    runtime.state.dirty = false
    runtime.state.pending = []
    const result = useRevealPin('s1', checklistId, view, showCompleted)
    runtime.state.pending.forEach((effect) => effect())
    if (!runtime.state.dirty) return result
  }
}

describe('useRevealPin', () => {
  beforeEach(() => {
    runtime.state.slots = []
  })

  /** The reveal asks for All: the pin is set while the view is still Mine, then the view moves. */
  const revealFromMine = (): void => {
    render('mine', false).pin('p2')
    expect(render('mine', false).pinnedId).toBeNull()
    expect(render('all', false).pinnedId).toBe('p2')
  }

  it('lists_the_pinned_step_once_the_view_moves_to_All', revealFromMine)

  it('ends_when_the_view_moves_away_from_All_and_stays_ended_on_return', () => {
    revealFromMine()
    expect(render('todo', false).pinnedId).toBeNull()
    expect(render('all', false).pinnedId).toBeNull()
  })

  it('ends_when_the_toggle_changes', () => {
    revealFromMine()
    expect(render('all', true).pinnedId).toBeNull()
    expect(render('all', false).pinnedId).toBeNull()
  })

  it('does_not_apply_to_another_checklist', () => {
    revealFromMine()
    expect(render('all', false, 'c2').pinnedId).toBeNull()
  })
})
