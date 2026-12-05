import { afterEach, describe, expect, it } from 'vitest'
import { useChecklistClockStore } from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { readClockNow, selectGroupKey } from './useOrderingNow'

const T0 = Date.parse('2026-12-04T10:00:00Z')
const MIN = 60_000
const running = (id: string, minutes: number) =>
  makeItem({ id, status: 'in_progress', startedAt: '2026-12-04T10:00:00Z', timeBox: { kind: 'duration', minutes }, alarm: { on: true, warnMinutes: 5 } })

interface MountedOrderingNow {
  readonly now: number
  readonly renders: number
  setItems(next: readonly ChecklistItem[]): void
  unmount(): void
}

/**
 * The hook is a zustand selector feeding a `useMemo` on [items, key]. There is no DOM to mount it in, so this drives the real
 * store and the hook's own selector and reader through those two React rules: a component re-renders when the selected key
 * changes (the store's `subscribe`), and the memo re-reads `now` only when the items or the key differ from the last render.
 */
function mountOrderingNow(initialItems: readonly ChecklistItem[]): MountedOrderingNow {
  let items = initialItems
  let renders = 0
  let key: string
  let memoDeps: { items: readonly ChecklistItem[]; key: string } | undefined
  let now = 0
  const render = (): void => {
    renders += 1
    key = selectGroupKey(items)(useChecklistClockStore.getState())
    if (memoDeps?.items !== items || memoDeps.key !== key) {
      memoDeps = { items, key }
      now = readClockNow()
    }
  }
  render()
  const unsubscribe = useChecklistClockStore.subscribe((state) => {
    if (selectGroupKey(items)(state) !== key) render()
  })
  return {
    get now() {
      return now
    },
    get renders() {
      return renders
    },
    setItems(next) {
      items = next
      render()
    },
    unmount: unsubscribe,
  }
}

describe('useOrderingNow', () => {
  const items = [running('a', 60), running('b', 90), makeItem({ id: 'plain' })]
  let view: MountedOrderingNow | undefined
  afterEach(() => {
    view?.unmount()
    view = undefined
  })

  it('keeps_now_and_does_not_re_render_while_clock_writes_move_no_step_to_another_group', () => {
    useChecklistClockStore.setState({ now: T0 })
    view = mountOrderingNow(items)
    for (const tick of [1000, 16_000, 31_000, 20 * MIN]) useChecklistClockStore.setState({ now: T0 + tick })
    expect(view.renders).toBe(1)
    expect(view.now).toBe(T0)
  })

  it('reads_the_fresh_now_when_a_step_goes_overdue', () => {
    useChecklistClockStore.setState({ now: T0 + 59 * MIN })
    view = mountOrderingNow(items)
    useChecklistClockStore.setState({ now: T0 + 59 * MIN + 30_000 })
    expect(view.renders).toBe(1)
    useChecklistClockStore.setState({ now: T0 + 61 * MIN })
    expect(view.renders).toBe(2)
    expect(view.now).toBe(T0 + 61 * MIN)
  })

  it('reads_the_fresh_now_when_the_items_change_even_with_no_group_moving', () => {
    useChecklistClockStore.setState({ now: T0 })
    view = mountOrderingNow(items)
    useChecklistClockStore.setState({ now: T0 + 5 * MIN })
    expect(view.now).toBe(T0)
    view.setItems([...items, makeItem({ id: 'c' })])
    expect(view.now).toBe(T0 + 5 * MIN)
  })
})
