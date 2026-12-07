// The repo has no jsdom or testing-library, so the hooks MergeDialog uses are swapped for a tiny runtime
// (state slots, and effects that re-run only when their deps change) and the component is called as a
// function; the radio group's props are then read and driven directly.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RadioGroup } from '@/components/ui/radio-group'
import type { MergeMethod } from '../../../shared/github'
import { MergeDialog, type MergeDialogProps } from './MergeDialog'

const runtime = vi.hoisted(() => {
  type Slot = { value?: unknown; deps?: readonly unknown[]; current?: unknown }
  const state = { slots: [] as Slot[], index: 0, pending: [] as Array<() => void>, dirty: false }
  const slot = (): Slot => (state.slots[state.index++] ??= {})
  return {
    state,
    useState(initial: unknown) {
      const own = slot()
      if (!('value' in own)) own.value = typeof initial === 'function' ? (initial as () => unknown)() : initial
      return [
        own.value,
        (next: unknown) => {
          const value = typeof next === 'function' ? (next as (previous: unknown) => unknown)(own.value) : next
          if (Object.is(value, own.value)) return
          own.value = value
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
    }
  }
})

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: runtime.useState,
  useRef: runtime.useRef,
  useEffect: runtime.useEffect
}))
vi.mock('@/state', () => ({
  useSettingsStore: Object.assign((select: (s: { settings: object }) => unknown) => select({ settings: {} }), {
    getState: () => ({ settings: {} })
  })
}))
vi.mock('@/state/gh-stack-store', () => ({
  useGhStackStore: Object.assign((select: (s: { state: null }) => unknown) => select({ state: null }), {
    getState: () => ({ state: null })
  })
}))

type Props = Pick<MergeDialogProps, 'allowedMergeMethods' | 'viewerDefaultMergeMethod' | 'open'>
type GroupProps = { value: MergeMethod; onValueChange(value: string): void }

/** One render of `MergeDialog` against the persisted hook state, then its effects, repeated until settled. */
function render(over: Props): GroupProps {
  const props: MergeDialogProps = {
    repositoryId: 'r',
    number: 1,
    title: 'T',
    headSha: 'abc',
    headBranch: 'feat',
    stack: null,
    onOpenChange: () => undefined,
    onMerged: () => undefined,
    restoreFocusTo: { current: null },
    restoreFocusFallbackTo: { current: null },
    ...over
  }
  for (;;) {
    runtime.state.index = 0
    runtime.state.dirty = false
    runtime.state.pending = []
    const tree = MergeDialog(props)
    runtime.state.pending.forEach((effect) => effect())
    if (!runtime.state.dirty) return groupProps(tree)
  }
}

function groupProps(node: ReactNode): GroupProps {
  let found: GroupProps | undefined
  const walk = (child: ReactNode): void => {
    Children.forEach(child, (item) => {
      if (!isValidElement<{ children?: ReactNode }>(item)) return
      if (item.type === RadioGroup) found = item.props as unknown as GroupProps
      walk((item as ReactElement<{ children?: ReactNode }>).props.children)
    })
  }
  walk(node)
  if (!found) throw new Error('MergeDialog rendered no RadioGroup')
  return found
}

describe('MergeDialog method across opens', () => {
  beforeEach(() => {
    runtime.state.slots = []
  })

  it('re_derives_the_method_when_open_goes_from_false_to_true', () => {
    // Mutation: drop the `open` effect and the stale first-render pick survives a reload.
    expect(render({ open: false, allowedMergeMethods: ['merge', 'squash', 'rebase'], viewerDefaultMergeMethod: 'squash' }).value).toBe('squash')
    expect(render({ open: true, allowedMergeMethods: ['merge', 'rebase'], viewerDefaultMergeMethod: 'rebase' }).value).toBe('rebase')
  })

  it('keeps_the_users_pick_when_the_props_change_while_the_dialog_stays_open', () => {
    // Mutation: add the props to the effect's deps and a refetch overrides the developer's choice.
    const open = { open: true, allowedMergeMethods: ['merge', 'squash', 'rebase'] as MergeMethod[], viewerDefaultMergeMethod: 'squash' as MergeMethod }
    expect(render(open).value).toBe('squash')
    render(open).onValueChange('rebase')
    expect(render(open).value).toBe('rebase')
    expect(render({ ...open, allowedMergeMethods: ['merge', 'squash'], viewerDefaultMergeMethod: 'merge' }).value).toBe('rebase')
  })
})
