// No renderer: the tile's only state is the menu's open flag, so the hooks are a one-slot store and the tile runs as a plain function.
import type * as React from 'react'
import { describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => {
  const state = { slots: [] as unknown[], cursor: 0 }
  const slot = <T>(init: () => T): T => {
    const index = state.cursor++
    if (!(index in state.slots)) state.slots[index] = init()
    return state.slots[index] as T
  }
  return {
    state,
    useRef: <T>(initial: T) => slot(() => ({ current: initial })),
    useState: <T>(initial: T) => {
      const cell = slot(() => ({ value: initial }))
      return [cell.value, (next: T) => void (cell.value = next)] as const
    }
  }
})

vi.mock('react', async (importOriginal) => ({ ...(await importOriginal<typeof React>()), useState: stand.useState, useRef: stand.useRef }))

import { isValidElement } from 'react'
import type { ComponentProps, ReactElement } from 'react'
import { DropdownMenu } from '@/components/ui/dropdown-menu'
import { CharacterAddTile } from './CharacterAddTile'
import type { CharacterAddTileProps } from './CharacterAddTile'

function render(overrides: Partial<CharacterAddTileProps> = {}): ComponentProps<typeof DropdownMenu> {
  stand.state.cursor = 0
  const element = CharacterAddTile({ loading: false, onImport: vi.fn(), ...overrides })
  if (!isValidElement(element) || element.type !== DropdownMenu) throw new Error('the tile no longer renders a DropdownMenu')
  return (element as ReactElement<ComponentProps<typeof DropdownMenu>>).props
}

describe('CharacterAddTile menu', () => {
  it('Given the tile is idle, When the menu is asked to open, Then it opens', () => {
    stand.state.slots = []
    render().onOpenChange!(true)
    expect(render().open).toBe(true)
  })

  it('Given an import is running, When Enter asks the menu to open and the import then ends, Then the menu stays closed', () => {
    // Mutation: gate only the rendered `open`; the request latches and the menu pops open when the import ends.
    stand.state.slots = []
    render({ loading: true }).onOpenChange!(true)
    expect(render({ loading: true }).open).toBe(false)
    expect(render({ loading: false }).open).toBe(false)
  })
})
