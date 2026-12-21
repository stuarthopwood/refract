// No jsdom: the section is rendered to a string and each switch is exercised through the props the real
// switch row receives (the AppearanceSection.reduce-motion.test.ts pattern).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import type { ValidatedTextField as ValidatedTextFieldComponent } from '@/components/ValidatedTextField'
import type { ToggleGroup as ToggleGroupComponent } from '@/components/ui/toggle-group'
import { PersonalAgentSection } from './PersonalAgentSection'
import { validatePersonaDraft } from './VoicePersonaGroup'

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  setPersonalAgentOrb: vi.fn(),
  setPersonalAgentCharacter: vi.fn(),
  setPersonalAgentCharacterPlacement: vi.fn(),
  setPersonalAgentCharacterSize: vi.fn(),
  rows: [] as { id: string; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void }[],
  groups: [] as { 'aria-labelledby': string; onValueChange: (value: string) => void }[],
  persona: [] as { id: string; value: string; hint?: (draft: string) => string; onCommit: (value: string) => Promise<boolean> }[],
  setPersona: vi.fn(),
  settingsErrors: {} as Record<string, { code: string; message: string }>,
  buttons: [] as { children?: unknown; onClick?: (event: never) => void }[],
  openSettings: vi.fn()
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
      setPersonalAgentCharacterPlacement: mocks.setPersonalAgentCharacterPlacement,
      setPersonalAgentCharacterSize: mocks.setPersonalAgentCharacterSize,
      setPersonalAgentMessageable: vi.fn()
    })
}))
vi.mock('@/state/view-store', () => ({ useViewStore: { getState: () => ({ openSettings: mocks.openSettings }) } }))
vi.mock('./RepliesGeminiVoiceGroup', () => ({ RepliesGeminiVoiceGroup: () => null }))
vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<{ Button: (props: never) => unknown }>()
  return {
    ...actual,
    Button: (props: { children?: unknown; onClick?: (event: never) => void }) => {
      mocks.buttons.push(props)
      return actual.Button(props as never)
    }
  }
})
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
vi.mock('@/components/ui/toggle-group', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown> & { ToggleGroup: typeof ToggleGroupComponent }>()
  return {
    ...actual,
    ToggleGroup: (props: Parameters<typeof ToggleGroupComponent>[0]) => {
      mocks.groups.push(props as unknown as (typeof mocks.groups)[number])
      return actual.ToggleGroup(props)
    }
  }
})

function render(settings: Record<string, unknown>): string {
  mocks.settings = settings
  mocks.rows.length = 0
  mocks.groups.length = 0
  mocks.persona.length = 0
  return renderToStaticMarkup(createElement(PersonalAgentSection))
}

const row = (id: string) => mocks.rows.find((r) => r.id === id)!
const orbRows = () => mocks.rows.filter((r) => r.id.startsWith('orb-toggle-'))
const characterRows = () => mocks.rows.filter((r) => r.id.startsWith('character-toggle'))

describe('Settings > Personal Agent (#2061, FR-237)', () => {
  beforeEach(() => {
    mocks.setPersonalAgentOrb.mockClear()
    mocks.setPersonalAgentCharacter.mockClear()
    mocks.setPersonalAgentCharacterPlacement.mockClear()
    mocks.setPersonalAgentCharacterSize.mockClear()
  })

  it('lists_the_three_character_placement_switches_and_one_labelled_native_switch_per_orb_placement', () => {
    const html = render({})
    expect(orbRows().map((r) => r.label)).toEqual(['Orb above the composer', 'Orb in the Session list'])
    expect(characterRows().map((r) => r.label)).toEqual(['Chat corner', 'Session list row', 'Above Add project'])
    const switches = [...characterRows(), ...orbRows()]
    expect(switches).toHaveLength(5)
    for (const r of switches) expect(html.match(new RegExp(`<button[^>]*id="${r.id}"[^>]*>`))?.[0]).toContain('role="switch"')
  })

  it('reads_a_missing_field_as_its_default_and_an_explicit_value_as_set', () => {
    render({ personalAgentOrbComposer: false })
    expect(row('character-toggle').checked).toBe(true)
    expect(row('character-toggle-row').checked).toBe(false)
    expect(row('character-toggle-footer').checked).toBe(false)
    expect(row('orb-toggle-personalAgentOrbComposer').checked).toBe(false)
    expect(row('orb-toggle-personalAgentOrbRow').checked).toBe(true)
    render({ personalAgentCharacter: false, personalAgentCharacterRow: true })
    expect(row('character-toggle').checked).toBe(false)
    expect(row('character-toggle-row').checked).toBe(true)
  })

  it('toggling_the_corner_switch_calls_setPersonalAgentCharacter_once', () => {
    render({})
    row('character-toggle').onCheckedChange(false)
    expect(mocks.setPersonalAgentCharacter).toHaveBeenCalledExactlyOnceWith(false)
    expect(mocks.setPersonalAgentCharacterPlacement).not.toHaveBeenCalled()
    expect(mocks.setPersonalAgentOrb).not.toHaveBeenCalled()
  })

  it.each([
    ['character-toggle-row', 'row'],
    ['character-toggle-footer', 'footer']
  ])('%s_writes_only_the_%s_placement', (id, placement) => {
    render({})
    row(id).onCheckedChange(true)
    expect(mocks.setPersonalAgentCharacterPlacement).toHaveBeenCalledExactlyOnceWith(placement, true)
    expect(mocks.setPersonalAgentCharacter).not.toHaveBeenCalled()
  })

  it('gives_each_placement_a_Small_Medium_Large_group_labelled_by_its_row_and_checked_at_the_stored_size', () => {
    const html = render({ personalAgentCharacterRowSize: 'large', personalAgentCharacterFooterSize: 'bogus' })
    for (const placement of ['corner', 'row', 'footer']) {
      const group = html.match(new RegExp(`<div[^>]*aria-labelledby="[^"]*character-size-${placement}-label"[^>]*>`))?.[0]
      expect(group).toContain('role="radiogroup"')
      for (const size of ['small', 'medium', 'large']) expect(html).toContain(`id="character-size-${placement}-${size}"`)
    }
    const checkedId = (placement: string) =>
      [...html.matchAll(new RegExp(`<button[^>]*id="(character-size-${placement}-\\w+)"[^>]*>`, 'g'))].find((m) => m[0].includes('aria-checked="true"'))?.[1]
    expect(checkedId('corner')).toBe('character-size-corner-medium')
    expect(checkedId('row')).toBe('character-size-row-large')
    expect(checkedId('footer')).toBe('character-size-footer-medium')
  })

  it('disables_a_size_group_while_its_switch_is_off_and_enables_it_when_on', () => {
    const segments = (html: string, placement: string) =>
      [...html.matchAll(new RegExp(`<button[^>]*id="character-size-${placement}-\\w+"[^>]*>`, 'g'))].map((m) => m[0])
    const off = render({})
    expect(segments(off, 'row').every((tag) => /\sdisabled(=|\s|>)/.test(tag))).toBe(true)
    expect(off).toContain('Turn on Session list row to choose a size.')
    expect(segments(off, 'corner').some((tag) => /\sdisabled(=|\s|>)/.test(tag))).toBe(false)
    expect(segments(render({ personalAgentCharacterRow: true }), 'row').some((tag) => /\sdisabled(=|\s|>)/.test(tag))).toBe(false)
  })

  it('shows_the_reason_at_full_contrast_and_the_px_values_in_the_description', () => {
    const off = render({})
    const reason = off.match(/<span[^>]*id="character-size-row-note"[^>]*>/)?.[0] ?? ''
    expect(reason).toContain('text-muted-foreground')
    expect(reason).not.toContain('opacity-50')
    const descriptionOf = (html: string, placement: string) => html.match(new RegExp(`<span[^>]*id="character-size-${placement}-description"[^>]*>[^<]*`))?.[0] ?? ''
    expect(descriptionOf(off, 'row')).toContain('Small 64 px, Medium 128 px, Large 256 px')
    expect(descriptionOf(off, 'row')).toContain('Shrinks to fit, and is hidden when there&#x27;s no room.')
    expect(descriptionOf(off, 'footer')).toContain('Shrinks to fit, and is hidden when there&#x27;s no room.')
    expect(descriptionOf(off, 'corner')).toContain('Hidden when the chat pane is narrow.')
    expect(descriptionOf(off, 'corner')).not.toContain('Show character')
    expect(descriptionOf(off, 'row')).not.toContain('Applies at once')
    expect(render({ personalAgentCharacterRow: true })).not.toContain('character-size-row-note')
  })

  it('indents_each_size_row_as_a_dependent_of_its_switch_and_labels_it_Size', () => {
    const html = render({})
    for (const placement of ['corner', 'row', 'footer']) {
      const toggleId = placement === 'corner' ? 'character-toggle' : `character-toggle-${placement}`
      const wrapper = html.split('<div>').find((chunk) => chunk.includes(`id="${toggleId}"`))
      expect(wrapper, placement).toBeDefined()
      expect(wrapper).toContain(`id="character-size-${placement}-label"`)
      expect(wrapper).toMatch(/<div class="@container pl-6">/)
    }
    expect(html.match(/<span[^>]*id="character-size-row-label"[^>]*>Size<\/span>/)).not.toBeNull()
  })

  it('puts_the_character_picker_after_the_placement_rows_and_before_the_orb_group', () => {
    const html = render({})
    const footerSize = html.indexOf('id="character-size-footer-label"')
    const picker = html.indexOf('data-testid="character-picker"')
    expect(footerSize).toBeGreaterThan(-1)
    expect(picker).toBeGreaterThan(footerSize)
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

  it('choosing_a_size_writes_only_that_placement_and_ignores_a_deselect_or_unknown_value', () => {
    render({ personalAgentCharacterRow: true })
    const rowGroup = mocks.groups.find((g) => g['aria-labelledby'].endsWith('character-size-row-label'))!
    rowGroup.onValueChange('large')
    rowGroup.onValueChange('')
    rowGroup.onValueChange('huge')
    expect(mocks.setPersonalAgentCharacterSize).toHaveBeenCalledExactlyOnceWith('row', 'large')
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

describe('Voice settings link (#3046, FR-011.8)', () => {
  it('has_no_voice_picker_of_its_own_and_a_Voice_settings_link_opens_the_Voice_page', () => {
    const html = render({})
    expect(html).not.toContain('Gemini voice')
    const button = mocks.buttons.find((props) => props.children === 'Voice settings')
    expect(html).toContain('Voice settings')
    button?.onClick?.({} as never)
    expect(mocks.openSettings).toHaveBeenCalledExactlyOnceWith('voice')
  })
})
