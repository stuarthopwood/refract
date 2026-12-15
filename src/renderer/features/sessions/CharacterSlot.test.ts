// No jsdom: the slot renders to static markup over mocked stores; the measured budget is injected.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { slotHeightBudget } from '@/features/character/characterSize'

const mocks = vi.hoisted(() => ({
  sessions: [] as { id: string; kind: string }[],
  settings: {} as Record<string, unknown>,
  available: true,
  budget: null as { width: number; maxHeight: number } | null
}))

vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }),
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings })
}))
vi.mock('@/features/character/useCharacterAvailable', () => ({ useCharacterAvailable: () => mocks.available }))
vi.mock('@/features/character/useSlotBudget', () => ({ useSlotBudget: () => ({ ref: () => undefined, budget: mocks.budget }) }))
vi.mock('@/features/character/AgentCharacter', () => ({
  AgentCharacter: ({ placement, sizePx, sessionId, className }: { placement: string; sizePx: number; sessionId: string; className?: string }) =>
    createElement('canvas', { 'data-placement': placement, 'data-size-px': sizePx, 'data-session': sessionId, className })
}))

import { CharacterSlot, slotMaxHeight } from './CharacterSlot'

const render = (placement: 'row' | 'footer') => renderToStaticMarkup(createElement(CharacterSlot, { placement }))
const sizeOf = (html: string): number | null => {
  const match = html.match(/data-size-px="(\d+)"/)
  return match ? Number(match[1]) : null
}

beforeEach(() => {
  mocks.sessions = [{ id: 'pa', kind: 'personal' }]
  mocks.settings = {}
  mocks.available = true
  mocks.budget = { width: 400, maxHeight: slotHeightBudget(1080) }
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

  it('Given the slot is not measured yet, When rendered, Then the slot is mounted but draws no character', () => {
    mocks.budget = null
    mocks.settings = { personalAgentCharacterFooterSize: 'large' }
    const html = render('footer')
    expect(html).toContain('data-character-slot="footer"')
    expect(html).not.toContain('data-size-px')
  })

  it.each([
    [700, 128],
    [800, 128],
    [1080, 256]
  ])('Given Large in the row and the footer and a %ipx tall list, When rendered, Then each character is %ipx', (navHeight, expected) => {
    mocks.settings = { personalAgentCharacterRowSize: 'large', personalAgentCharacterFooterSize: 'large' }
    mocks.budget = { width: 400, maxHeight: slotHeightBudget(navHeight) }
    expect([sizeOf(render('row')), sizeOf(render('footer'))]).toEqual([expected, expected])
  })

  it.each([
    [200, 128],
    [100, 64],
    [40, 32]
  ])('Given Large and a slot %ipx wide in a tall list, When rendered, Then the character is %ipx', (width, expected) => {
    mocks.settings = { personalAgentCharacterRowSize: 'large' }
    mocks.budget = { width, maxHeight: slotHeightBudget(1080) }
    expect(sizeOf(render('row'))).toBe(expected)
  })

  it('Given a list too short for 32px, When rendered, Then no character is drawn', () => {
    mocks.budget = { width: 400, maxHeight: slotHeightBudget(120) }
    expect(sizeOf(render('footer'))).toBeNull()
  })

  it('Given Medium and room to spare, When rendered, Then the chosen size is kept', () => {
    expect(sizeOf(render('footer'))).toBe(128)
  })

  it('Given a footer slot whose budget only just holds 128 px, When rendered, Then its 8 px gap is deducted so the footer drops to 64 px while the row keeps 128 px', () => {
    mocks.settings = { personalAgentCharacterRowSize: 'large', personalAgentCharacterFooterSize: 'large' }
    mocks.budget = { width: 400, maxHeight: slotHeightBudget(512) }
    expect([sizeOf(render('row')), sizeOf(render('footer'))]).toEqual([128, 64])
  })

  it.each([
    [288, 72, 64],
    [284, 71, 32]
  ])('Given a %ipx tall list (budget %ipx), When rendered, Then the Large footer character is %ipx', (navHeight, budget, expected) => {
    expect(slotHeightBudget(navHeight)).toBe(budget)
    mocks.settings = { personalAgentCharacterFooterSize: 'large' }
    mocks.budget = { width: 400, maxHeight: slotHeightBudget(navHeight) }
    expect(sizeOf(render('footer'))).toBe(expected)
  })

  it('Given a budget, When the gap is deducted, Then only the footer loses 8 px', () => {
    expect(slotMaxHeight(72, 'footer')).toBe(64)
    expect(slotMaxHeight(72, 'row')).toBe(72)
  })

  it('Given the footer character, When rendered, Then its spacing sits on the character so an empty slot adds none', () => {
    const footer = render('footer')
    expect(footer).toContain('class="mb-2"')
    expect(footer).not.toMatch(/data-character-slot="footer"[^>]*(my-|mb-|mt-|gap-)/)
    expect(render('row')).not.toContain('mb-2')
  })

  it('Given any size, When rendered, Then the slot has no fixed height or clipping so the row grows to fit', () => {
    const html = render('row')
    expect(html).not.toMatch(/overflow-hidden|overflow-clip|\bh-\d|max-h-/)
  })
})
