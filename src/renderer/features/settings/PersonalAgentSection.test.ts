// No jsdom: the section is rendered to a string and each switch is exercised through the props the real
// switch row receives (the AppearanceSection.reduce-motion.test.ts pattern).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import type { ValidatedTextField as ValidatedTextFieldComponent } from '@/components/ValidatedTextField'
import { PersonalAgentSection } from './PersonalAgentSection'
import { validatePersonaDraft } from './VoicePersonaGroup'

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  setPersonalAgentOrb: vi.fn(),
  setPersonalAgentCharacter: vi.fn(),
  rows: [] as { id: string; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void }[],
  persona: [] as { id: string; value: string; hint?: (draft: string) => string; onCommit: (value: string) => Promise<boolean> }[],
  setPersona: vi.fn(),
  settingsErrors: {} as Record<string, { code: string; message: string }>
}))

vi.mock('@/state/voice-gemini-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useVoiceGeminiStore: (select: (state: object) => unknown) => select({ setPersona: mocks.setPersona, settingsErrors: mocks.settingsErrors })
}))
vi.mock('@/components/ValidatedTextField', async (importOriginal) => {
  const actual = await importOriginal<{ ValidatedTextField: typeof ValidatedTextFieldComponent }>()
  return {
    ...actual,
    ValidatedTextField: (props: Parameters<typeof ValidatedTextFieldComponent>[0]) => {
      mocks.persona.push(props as unknown as (typeof mocks.persona)[number])
      return createElement(actual.ValidatedTextField, props)
    }
  }
})
vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: object) => unknown) => select({ sessions: [], rename: vi.fn() }),
  useSettingsStore: (select: (state: object) => unknown) =>
    select({
      settings: mocks.settings,
      setPersonalAgentOrb: mocks.setPersonalAgentOrb,
      setPersonalAgentCharacter: mocks.setPersonalAgentCharacter,
      setPersonalAgentMessageable: vi.fn()
    })
}))
vi.mock('./CharacterPicker', () => ({ CharacterPicker: () => createElement('div', { 'data-testid': 'character-picker' }) }))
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
  mocks.persona.length = 0
  return renderToStaticMarkup(createElement(PersonalAgentSection))
}

const row = (id: string) => mocks.rows.find((r) => r.id === id)!
const orbRows = () => mocks.rows.filter((r) => r.id.startsWith('orb-toggle-'))

describe('Settings > Personal Agent (#2061, FR-237)', () => {
  beforeEach(() => {
    mocks.setPersonalAgentOrb.mockClear()
    mocks.setPersonalAgentCharacter.mockClear()
  })

  it('lists_the_character_switch_and_one_labelled_native_switch_per_orb_placement', () => {
    const html = render({})
    expect(orbRows().map((r) => r.label)).toEqual(['Orb above the composer', 'Orb in the Session list'])
    expect(row('character-toggle').label).toBe('Show character')
    const placementRows = [row('character-toggle'), ...orbRows()]
    expect(placementRows).toHaveLength(3)
    for (const r of placementRows) expect(html.match(new RegExp(`<button[^>]*id="${r.id}"[^>]*>`))?.[0]).toContain('role="switch"')
  })

  it('reads_a_missing_field_as_on_and_an_explicit_false_as_off', () => {
    render({ personalAgentOrbComposer: false })
    expect(row('character-toggle').checked).toBe(true)
    expect(row('orb-toggle-personalAgentOrbComposer').checked).toBe(false)
    expect(row('orb-toggle-personalAgentOrbRow').checked).toBe(true)
    render({ personalAgentCharacter: false })
    expect(row('character-toggle').checked).toBe(false)
  })

  it('toggling_the_character_switch_calls_setPersonalAgentCharacter_once', () => {
    render({})
    row('character-toggle').onCheckedChange(false)
    expect(mocks.setPersonalAgentCharacter).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.setPersonalAgentOrb).not.toHaveBeenCalled()
  })

  it('puts_the_character_picker_in_the_Character_group_directly_under_the_switch', () => {
    const html = render({})
    const toggle = html.indexOf('id="character-toggle"')
    const picker = html.indexOf('data-testid="character-picker"')
    expect(toggle).toBeGreaterThan(-1)
    expect(picker).toBeGreaterThan(toggle)
    expect(picker).toBeLessThan(html.indexOf('State orb'))
  })

  it.each([
    ['orb-toggle-personalAgentOrbComposer', 'composer'],
    ['orb-toggle-personalAgentOrbRow', 'row']
  ])('%s_writes_only_the_%s_placement', (id, placement) => {
    render({})
    row(id).onCheckedChange(false)
    expect(mocks.setPersonalAgentOrb).toHaveBeenCalledExactlyOnceWith(placement, false)
  })
})

describe('Voice persona (#2931, FR-011, US5/AC1-2)', () => {
  const field = () => mocks.persona.find((props) => props.id === 'voice-persona')!

  it('is_labelled_empty_by_default_and_counts_against_the_4000_limit', () => {
    const html = render({})
    expect(html).toContain('aria-label="Persona"')
    expect(html).toContain('0 of 4000 characters')
    expect(field().value).toBe('')
  })

  it('shows_the_saved_persona_and_counts_its_trimmed_length', () => {
    const html = render({ voicePersona: 'Warm and brief.' })
    expect(field().value).toBe('Warm and brief.')
    expect(field().hint?.('  Warm and brief.  ')).toBe('15 of 4000 characters')
    expect(html).toContain('Warm and brief.')
  })

  it('commits_through_setPersona_and_passes_the_stored_value_on', () => {
    render({})
    void field().onCommit('Calm')
    expect(mocks.setPersona).toHaveBeenCalledExactlyOnceWith('Calm')
  })

  it('shows_a_failed_persona_save_inline_as_plain_text', () => {
    mocks.settingsErrors = { persona: { code: 'keystore_unavailable', message: 'raw backend text' } }
    const html = render({})
    mocks.settingsErrors = {}
    expect(html).toContain('role="alert"')
    expect(html).not.toContain('raw backend text')
  })

  it.each([
    ['  calm  ', 'calm'],
    ['', ''],
    ['   ', ''],
    ['a'.repeat(4000), 'a'.repeat(4000)],
    [`  ${'a'.repeat(4000)}  `, 'a'.repeat(4000)],
    ['é'.repeat(4000), 'é'.repeat(4000)]
  ])('validatePersonaDraft_accepts_%j_as_the_trimmed_value', (draft, stored) => {
    expect(validatePersonaDraft(draft)).toEqual({ ok: true, value: stored })
  })

  it.each([
    ['one over the limit', 'a'.repeat(4001), '(now 4001)'],
    ['a NUL character', 'a\0b', 'null characters']
  ])('validatePersonaDraft_rejects_%s_with_a_sentence_instead_of_a_value', (_name, draft, fragment) => {
    const result = validatePersonaDraft(draft)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.message).toContain(fragment)
  })
})
