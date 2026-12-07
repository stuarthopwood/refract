// No jsdom: the section is rendered to a string and each switch is exercised through the props the real
// switch row receives (the AppearanceSection.reduce-motion.test.ts pattern).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import { PersonalAgentSection } from './PersonalAgentSection'

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  setPersonalAgentOrb: vi.fn(),
  rows: [] as { id: string; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void }[]
}))

vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [], rename: vi.fn() }),
  useSettingsStore: (select: (state: object) => unknown) =>
    select({ settings: mocks.settings, setPersonalAgentOrb: mocks.setPersonalAgentOrb, setPersonalAgentMessageable: vi.fn() })
}))
vi.mock('@/components/SettingSwitchRow', async (importOriginal) => {
  const actual = await importOriginal<{ SettingSwitchRow: typeof SettingSwitchRowComponent }>()
  return {
    SettingSwitchRow: (props: Parameters<typeof SettingSwitchRowComponent>[0]) => {
      mocks.rows.push(props)
      return actual.SettingSwitchRow(props)
    }
  }
})

function render(settings: Record<string, unknown>): string {
  mocks.settings = settings
  mocks.rows.length = 0
  return renderToStaticMarkup(createElement(PersonalAgentSection))
}

const row = (id: string) => mocks.rows.find((r) => r.id === id)!
const orbRows = () => mocks.rows.filter((r) => r.id.startsWith('orb-toggle-'))

describe('Settings > Personal Agent (#2061, FR-237)', () => {
  beforeEach(() => mocks.setPersonalAgentOrb.mockClear())

  it('lists_one_labelled_native_switch_per_placement', () => {
    const html = render({})
    expect(orbRows().map((r) => r.label)).toEqual(['Orb in chat', 'Orb above the composer', 'Orb in the Session list'])
    for (const r of orbRows()) expect(html.match(new RegExp(`<button[^>]*id="${r.id}"[^>]*>`))?.[0]).toContain('role="switch"')
  })

  it('reads_a_missing_field_as_on_and_an_explicit_false_as_off', () => {
    render({ personalAgentOrbComposer: false })
    expect(row('orb-toggle-personalAgentOrbChat').checked).toBe(true)
    expect(row('orb-toggle-personalAgentOrbComposer').checked).toBe(false)
    expect(row('orb-toggle-personalAgentOrbRow').checked).toBe(true)
  })

  it.each([
    ['orb-toggle-personalAgentOrbChat', 'chat'],
    ['orb-toggle-personalAgentOrbComposer', 'composer'],
    ['orb-toggle-personalAgentOrbRow', 'row']
  ])('%s_writes_only_the_%s_placement', (id, placement) => {
    render({})
    row(id).onCheckedChange(false)
    expect(mocks.setPersonalAgentOrb).toHaveBeenCalledExactlyOnceWith(placement, false)
  })
})
