import { describe, expect, test } from 'vitest'
import { type MenuBarKeyInput, menuBarTargetIndex } from './menubar'

const base: MenuBarKeyInput = { key: 'ArrowRight', altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, currentIndex: 2, count: 6 }
const press = (over: Partial<MenuBarKeyInput>): number | null => menuBarTargetIndex({ ...base, ...over })

describe('menu bar keyboard focus (#2279)', () => {
  test('Given the last item, When Right is pressed, Then focus wraps to the first', () => {
    expect(press({ currentIndex: 5 })).toBe(0)
  })

  test('Given the first item, When Left is pressed, Then focus wraps to the last', () => {
    expect(press({ key: 'ArrowLeft', currentIndex: 0 })).toBe(5)
  })

  test('Given a middle item, When Right, Left, Home or End is pressed, Then focus moves to the matching item', () => {
    expect(press({})).toBe(3)
    expect(press({ key: 'ArrowLeft' })).toBe(1)
    expect(press({ key: 'Home' })).toBe(0)
    expect(press({ key: 'End' })).toBe(5)
  })

  test('Given a key the bar does not own, Then it is left to the item (Radix opens its menu on ArrowDown)', () => {
    expect(press({ key: 'ArrowDown' })).toBeNull()
    expect(press({ key: 'Enter' })).toBeNull()
  })

  test('Given a target that is not a bar item (portalled menu content), Then the bar ignores the key', () => {
    expect(press({ currentIndex: -1 })).toBeNull()
  })

  test('Given an already-handled event, Then the bar ignores it', () => {
    expect(press({ defaultPrevented: true })).toBeNull()
  })

  test('Given Alt, Ctrl or Meta held, Then the bar leaves the chord alone', () => {
    expect(press({ altKey: true })).toBeNull()
    expect(press({ ctrlKey: true })).toBeNull()
    expect(press({ metaKey: true })).toBeNull()
  })

  test('Given no items, Then no key moves focus', () => {
    expect(press({ count: 0 })).toBeNull()
  })
})
