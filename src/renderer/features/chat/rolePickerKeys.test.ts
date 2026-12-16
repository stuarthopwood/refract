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

import { filterKeyAction, roleRowKeyAction } from './rolePickerKeys'
import { isOwnSwitcherEvent } from './useRoleCycleShortcut'

describe('roleRowKeyAction', () => {
  it.each([
    ['ArrowLeft', 'previous'],
    ['ArrowRight', 'next'],
    ['Home', 'first'],
    ['End', 'last'],
    ['ArrowDown', 'filter'],
    ['Tab', 'filter'],
    ['Enter', 'select'],
    [' ', 'select'],
    ['Escape', 'close'],
    ['a', 'type']
  ] as const)('maps %s to %s', (key, action) => {
    expect(roleRowKeyAction(key)).toBe(action)
  })

  it('leaves ArrowUp and other named keys to the menu', () => {
    expect(roleRowKeyAction('ArrowUp')).toBeNull()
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
