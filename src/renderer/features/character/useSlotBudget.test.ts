// No jsdom: the slot and its nav are plain objects and ResizeObserver is a stub that records what it watches.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { observeSlotBudget } from './useSlotBudget'

interface Watcher {
  callback: () => void
  watched: object[]
  disconnect: Mock
}

const watchers: Watcher[] = []

class StubResizeObserver {
  private readonly watcher: Watcher
  constructor(callback: () => void) {
    this.watcher = { callback, watched: [], disconnect: vi.fn() }
    watchers.push(this.watcher)
  }
  observe(target: object): void {
    this.watcher.watched.push(target)
  }
  disconnect(): void {
    this.watcher.disconnect()
  }
}

const nav = { clientHeight: 800 }
const slot = { clientWidth: 300.6, closest: (selector: string) => (selector === 'nav' ? nav : null) }
const asElement = (value: object): HTMLElement => value as unknown as HTMLElement

describe('observeSlotBudget', () => {
  beforeEach(() => {
    watchers.length = 0
    nav.clientHeight = 800
    vi.stubGlobal('ResizeObserver', StubResizeObserver)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('Given a slot in a 800px list, When observed, Then the first budget is the whole-pixel width and a quarter of the height', () => {
    const onChange = vi.fn()
    observeSlotBudget(asElement(slot), onChange)
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ width: 300, maxHeight: 200 })
  })

  it('Given the list is resized, When the observer fires, Then the budget follows the new height', () => {
    const onChange = vi.fn()
    observeSlotBudget(asElement(slot), onChange)
    nav.clientHeight = 480
    watchers[0]!.callback()
    expect(onChange).toHaveBeenLastCalledWith({ width: 300, maxHeight: 120 })
  })

  it('Given a slot and its list, When observed, Then both are watched by the one observer', () => {
    observeSlotBudget(asElement(slot), vi.fn())
    expect(watchers).toHaveLength(1)
    expect(watchers[0]!.watched).toEqual([slot, nav])
  })

  it('Given a slot outside any list, When observed, Then the height does not limit it', () => {
    const onChange = vi.fn()
    observeSlotBudget(asElement({ clientWidth: 200, closest: () => null }), onChange)
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ width: 200, maxHeight: Number.POSITIVE_INFINITY })
  })

  it('Given a running observation, When stopped, Then the observer is disconnected', () => {
    const stop = observeSlotBudget(asElement(slot), vi.fn())
    stop()
    expect(watchers[0]!.disconnect).toHaveBeenCalledTimes(1)
  })
})
