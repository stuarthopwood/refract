// No jsdom: the slot renders to static markup over mocked stores; the measured width is injected.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; kind: string }[],
  settings: {} as Record<string, unknown>,
  available: true,
  width: null as number | null
}))

vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings })
}))
vi.mock('@/features/character/useCharacterAvailable', () => ({ useCharacterAvailable: () => mocks.available }))
vi.mock('@/features/character/useSlotWidth', () => ({ useSlotWidth: () => ({ ref: () => undefined, width: mocks.width }) }))
vi.mock('@/features/character/AgentCharacter', () => ({
  AgentCharacter: ({ placement, sizePx, sessionId }: { placement: string; sizePx: number; sessionId: string }) =>
    createElement('canvas', { 'data-placement': placement, 'data-size-px': sizePx, 'data-session': sessionId })
}))

import { CharacterSlot } from './CharacterSlot'

const render = (placement: 'row' | 'footer') => renderToStaticMarkup(createElement(CharacterSlot, { placement }))

beforeEach(() => {
  mocks.sessions = [{ id: 'pa', kind: 'personal' }]
  mocks.settings = {}
  mocks.available = true
  mocks.width = null
})

describe('CharacterSlot', () => {
  it('Given no Personal Agent Session, When rendered, Then nothing is rendered and no height is reserved', () => {
    mocks.sessions = [{ id: 'p1', kind: 'project' }]
    expect(render('row')).toBe('')
    expect(render('footer')).toBe('')
  })

  it('Given the placement switch is off, When rendered, Then nothing is rendered', () => {
    mocks.available = false
    expect(render('footer')).toBe('')
  })

  it('Given the Personal Agent Session and the switch on, When rendered, Then the slot holds that placement for that Session', () => {
    const html = render('row')
    expect(html).toContain('data-character-slot="row"')
    expect(html).toContain('data-placement="row"')
    expect(html).toContain('data-session="pa"')
  })

  it('Given the slot is not measured yet, When rendered, Then the chosen size is used', () => {
    mocks.settings = { personalAgentCharacterFooterSize: 'large' }
    expect(render('footer')).toContain('data-size-px="256"')
  })

  it.each([
    [40, 32],
    [64, 64],
    [100, 64],
    [200, 128],
    [300, 256]
  ])('Given Large and a slot %ipx wide, When rendered, Then the character is %ipx', (width, expected) => {
    mocks.settings = { personalAgentCharacterRowSize: 'large' }
    mocks.width = width
    expect(render('row')).toContain(`data-size-px="${expected}"`)
  })

  it('Given Medium and a slot wider than it, When rendered, Then the chosen size is kept', () => {
    mocks.width = 300
    expect(render('footer')).toContain('data-size-px="128"')
  })

  it('Given any size, When rendered, Then the slot has no fixed height or clipping so the row grows to fit', () => {
    const html = render('row')
    expect(html).not.toMatch(/overflow-hidden|overflow-clip|\bh-\d|max-h-/)
  })
})
