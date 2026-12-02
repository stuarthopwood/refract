import { describe, expect, test } from 'vitest'
import { hasClassToken } from './classToken'
import { INSET_FOCUS_OUTLINE_CLASS } from './focus-classes'
import { MENU_BAR_ITEM_CLASS, menuBarTargetIndex } from './menubar'

describe('menu bar keyboard focus (#2279)', () => {
  test('Given the last item, When Right is pressed, Then focus wraps to the first', () => {
    expect(menuBarTargetIndex('ArrowRight', 5, 6)).toBe(0)
  })

  test('Given the first item, When Left is pressed, Then focus wraps to the last', () => {
    expect(menuBarTargetIndex('ArrowLeft', 0, 6)).toBe(5)
  })

  test('Given a middle item, When Right, Left, Home or End is pressed, Then focus moves to the matching item', () => {
    expect(menuBarTargetIndex('ArrowRight', 2, 6)).toBe(3)
    expect(menuBarTargetIndex('ArrowLeft', 2, 6)).toBe(1)
    expect(menuBarTargetIndex('Home', 2, 6)).toBe(0)
    expect(menuBarTargetIndex('End', 2, 6)).toBe(5)
  })

  test('Given a key the bar does not own, Then it is left to the item (Radix opens its menu on ArrowDown)', () => {
    expect(menuBarTargetIndex('ArrowDown', 2, 6)).toBeNull()
    expect(menuBarTargetIndex('Enter', 2, 6)).toBeNull()
  })

  test('Given no items, Then no key moves focus', () => {
    expect(menuBarTargetIndex('ArrowRight', 0, 0)).toBeNull()
  })
})

describe('menu bar item look (#2279)', () => {
  test('Given an item, Then hover and the open state share the accent fill and focus uses the shared inset outline', () => {
    expect(hasClassToken(MENU_BAR_ITEM_CLASS, 'hover:bg-accent')).toBe(true)
    expect(hasClassToken(MENU_BAR_ITEM_CLASS, 'aria-expanded:bg-accent')).toBe(true)
    expect(MENU_BAR_ITEM_CLASS).toContain(INSET_FOCUS_OUTLINE_CLASS)
  })
})
