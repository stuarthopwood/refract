import { describe, expect, it, vi } from 'vitest'

// useRoleCycleShortcut imports the store barrel, which touches `window`/`document` at import time.
vi.hoisted(() => {
  const noop = (): undefined => undefined
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), refract: {}, setTimeout: () => 0, clearTimeout: noop })
  vi.stubGlobal('document', { addEventListener: noop, removeEventListener: noop, hidden: false, visibilityState: 'visible', activeElement: null, body: {}, querySelector: () => null, getElementById: () => null, createElement: () => ({ style: {}, setAttribute: noop }), documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.stubGlobal('requestAnimationFrame', () => 0)
})
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))

import { filterKeyAction, roleRowKeyAction, scrollActiveIntoView } from './rolePickerKeys'
import { isOwnSwitcherEvent } from './useRoleCycleShortcut'

describe('roleRowKeyAction', () => {
  it.each([
    ['ArrowLeft', 'previous'],
    ['ArrowRight', 'next'],
    ['Home', 'first'],
    ['End', 'last'],
    ['ArrowDown', 'filter'],
    ['ArrowUp', 'entry'],
    ['Tab', 'filter'],
    ['Enter', 'select'],
    [' ', 'select'],
    ['Escape', 'close'],
    ['a', 'type']
  ] as const)('maps %s to %s', (key, action) => {
    expect(roleRowKeyAction(key)).toBe(action)
  })

  it('leaves other named keys to the menu', () => {
    expect(roleRowKeyAction('F2')).toBeNull()
  })
})

describe('filterKeyAction', () => {
  it.each([
    ['ArrowUp', 'up'],
    ['ArrowDown', 'down'],
    ['Enter', 'select'],
    ['Escape', 'close'],
    ['Tab', 'roles']
  ] as const)('maps %s to %s', (key, action) => {
    expect(filterKeyAction(key)).toBe(action)
  })

  it('lets printable keys edit the text', () => {
    expect(filterKeyAction('a')).toBeNull()
  })
})

describe('isOwnSwitcherEvent', () => {
  it('accepts only an event addressed to this Session', () => {
    expect(isOwnSwitcherEvent(new CustomEvent('refract:open-role-switcher', { detail: 's1' }), 's1')).toBe(true)
    expect(isOwnSwitcherEvent(new CustomEvent('refract:open-role-switcher', { detail: 's2' }), 's1')).toBe(false)
  })
})

describe('scrollActiveIntoView', () => {
  function picker(inside: object) {
    const chip = { scrollIntoView: vi.fn() }
    const model = { scrollIntoView: vi.fn() }
    const body = { contains: (el: object) => el === inside, querySelectorAll: () => [chip, model] }
    return { body: body as unknown as Element, chip, model }
  }

  it('Scenario: Given the menu just opened with focus on a Mode item, Then nothing scrolls, so the Mode items stay in view', () => {
    const modeItem = {}
    const { body, chip, model } = picker({})
    scrollActiveIntoView(body, modeItem as Element)
    expect(chip.scrollIntoView).not.toHaveBeenCalled()
    expect(model.scrollIntoView).not.toHaveBeenCalled()
  })

  it('Scenario: Given focus is in the role row, Then the active chip and model scroll into view', () => {
    const roleRow = {}
    const { body, chip, model } = picker(roleRow)
    scrollActiveIntoView(body, roleRow as Element)
    expect(chip.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
    expect(model.scrollIntoView).toHaveBeenCalledOnce()
  })

  it('does nothing with no body or no focused element', () => {
    const { body, chip } = picker({})
    scrollActiveIntoView(null, {} as Element)
    scrollActiveIntoView(body, null)
    expect(chip.scrollIntoView).not.toHaveBeenCalled()
  })
})
