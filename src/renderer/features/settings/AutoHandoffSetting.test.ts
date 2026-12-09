// No jsdom: the row is rendered to a string and its switch is exercised through the props the real
// switch row receives (the PersonalAgentSection.test.ts pattern).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import { AutoHandoffSetting } from './AutoHandoffSetting'

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  setAutoHandoff: vi.fn(),
  rows: [] as { id: string; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void }[]
}))

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings, setAutoHandoff: mocks.setAutoHandoff })
}))
vi.mock('@/components/SettingSwitchRow', async (importOriginal) => {
  const actual = await importOriginal<{ SettingSwitchRow: typeof SettingSwitchRowComponent }>()
  return {
    ...actual,
    SettingSwitchRow: (props: Parameters<typeof SettingSwitchRowComponent>[0]) => {
      mocks.rows.push(props)
      return actual.SettingSwitchRow(props)
    }
  }
})

const ID = 'auto-handoff-toggle'

function render(settings: Record<string, unknown>): string {
  mocks.settings = settings
  mocks.rows.length = 0
  return renderToStaticMarkup(createElement(AutoHandoffSetting))
}

const helpText = (html: string): string => html.match(new RegExp(`<span id="${ID}-description"[^>]*>(.*?)</span>`))?.[1] ?? ''

describe('Settings > Automatic handoff', () => {
  beforeEach(() => mocks.setAutoHandoff.mockReset())

  it('builds_exactly_one_row_from_the_shared_switch_row_labelled_Automatic_handoff', () => {
    render({})
    expect(mocks.rows).toHaveLength(1)
    expect(mocks.rows[0]).toMatchObject({ id: ID, label: 'Automatic handoff' })
  })

  it('exposes_a_native_switch_named_by_its_label_and_described_by_the_help_line', () => {
    const html = render({})
    const button = html.match(new RegExp(`<button[^>]*id="${ID}"[^>]*>`))?.[0] ?? ''
    expect(button).toContain('role="switch"')
    expect(button).toContain(`aria-describedby="${ID}-description"`)
    expect(html).toMatch(new RegExp(`<label[^>]*for="${ID}"[^>]*>Automatic handoff</label>`))
    expect(helpText(html).length).toBeGreaterThan(0)
  })

  it('describes_the_threshold_idle_summary_subagents_and_when_each_state_applies', () => {
    expect(helpText(render({}))).toBe(
      'At 500 model calls, Refract hands off to a fresh Conversation when the Session is idle, carrying a summary, and stops running subagents. Turning it on takes effect in the next Conversation; turning it off takes effect straight away.'
    )
  })

  it.each([
    ['a missing field', {}, true],
    ['an explicit true', { autoHandoff: true }, true],
    ['an explicit false', { autoHandoff: false }, false]
  ])('reads_%s_as_checked_%s', (_name, settings, checked) => {
    render(settings)
    expect(mocks.rows[0]?.checked).toBe(checked)
  })

  it('writes_false_through_setAutoHandoff_when_switched_off', () => {
    render({})
    mocks.rows[0]?.onCheckedChange(false)
    expect(mocks.setAutoHandoff).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('writes_true_through_setAutoHandoff_when_switched_on', () => {
    render({ autoHandoff: false })
    mocks.rows[0]?.onCheckedChange(true)
    expect(mocks.setAutoHandoff).toHaveBeenCalledExactlyOnceWith(true)
  })
})
