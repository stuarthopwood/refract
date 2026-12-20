// No jsdom: the group is rendered to a string against stubbed stores. The model select and the toggle groups are
// observed through the props they receive (the SettingSwitchRow pattern); effects are captured and run by hand because
// a server render never runs them.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionSelect as OptionSelectComponent } from '@/components/OptionSelect'
import type { Button as ButtonComponent } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ToggleGroup as ToggleGroupComponent } from '@/components/ui/toggle-group'
import type { IpcError, IpcErrorCode } from '../../../shared/ipc'
import type { GeminiModelList } from '../../../shared/model'
import { GeminiVoiceGroup } from './GeminiVoiceGroup'
import { GEMINI_TERMS_URL } from './gemini-voice-text'

type SelectProps = Parameters<typeof OptionSelectComponent>[0]
type GroupProps = Parameters<typeof ToggleGroupComponent>[0]
type ButtonProps = Parameters<typeof ButtonComponent>[0]

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  gemini: {} as Record<string, unknown>,
  selects: [] as SelectProps[],
  groups: [] as GroupProps[],
  effects: [] as (() => void)[],
  effectDeps: [] as (readonly unknown[])[],
  buttons: [] as ButtonProps[],
  refreshKeyStatus: vi.fn(),
  loadModels: vi.fn(),
  setThinkingLevel: vi.fn(),
  setLiveVoice: vi.fn(),
  liveError: null as { code: string; message: string } | null,
  useLocalThisTime: vi.fn(),
  clearLiveError: vi.fn(),
  download: vi.fn(),
  models: { stt: 'ready', tts: 'ready' } as { stt: string; tts: string }
}))

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings })
}))
vi.mock('@/state/voice-gemini-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useVoiceGeminiStore: (select: (state: object) => unknown) => select(mocks.gemini)
}))
vi.mock('@/state/voice-store', () => ({
  useVoiceStore: (select: (state: object) => unknown) =>
    select({ liveError: mocks.liveError, clearLiveError: mocks.clearLiveError, download: mocks.download, status: { model: mocks.models.stt, tts: { model: mocks.models.tts } } })
}))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEffect: (effect: () => void, deps: readonly unknown[] = []) => {
    mocks.effects.push(effect)
    mocks.effectDeps.push(deps)
  }
}))
vi.mock('@/components/OptionSelect', () => ({
  OptionSelect: (props: SelectProps) => {
    mocks.selects.push(props)
    return null
  }
}))
vi.mock('@/components/ui/toggle-group', async (importOriginal) => {
  const actual = await importOriginal<{ ToggleGroup: typeof ToggleGroupComponent }>()
  return {
    ...actual,
    ToggleGroup: (props: GroupProps) => {
      mocks.groups.push(props)
      return createElement(actual.ToggleGroup, props)
    }
  }
})
vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<{ Button: typeof ButtonComponent }>()
  return {
    ...actual,
    Button: (props: ButtonProps) => {
      mocks.buttons.push(props)
      return actual.Button(props)
    }
  }
})

interface Scene {
  settings?: Record<string, unknown>
  keySet?: boolean | null
  keyStatusError?: IpcError | null
  keyError?: IpcError | null
  keyEpoch?: number
  models?: Record<string, GeminiModelList>
  errors?: Record<string, IpcError>
  settingsErrors?: Record<string, IpcError>
  localOnce?: Record<string, true>
  liveError?: { code: string; message: string } | null
  speechModel?: string
  ttsModel?: string
}

function render({ settings = {}, keySet = true, keyStatusError = null, keyError = null, keyEpoch = 0, models = {}, errors = {}, settingsErrors = {}, localOnce = {}, liveError = null, speechModel = 'ready', ttsModel = 'ready' }: Scene = {}): string {
  mocks.settings = settings
  mocks.liveError = liveError
  mocks.models = { stt: speechModel, tts: ttsModel }
  mocks.gemini = { keySet, keyStatusError, keyError, keyEpoch, models, errors, settingsErrors, localOnce, refreshKeyStatus: mocks.refreshKeyStatus, loadModels: mocks.loadModels, setThinkingLevel: mocks.setThinkingLevel, setLiveVoice: mocks.setLiveVoice, useLocalThisTime: mocks.useLocalThisTime }
  mocks.selects.length = 0
  mocks.groups.length = 0
  mocks.buttons.length = 0
  mocks.effects.length = 0
  mocks.effectDeps.length = 0
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(GeminiVoiceGroup) as ReactElement))
}

const openingTag = (html: string, id: string) => new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? ''
const isDisabled = (tag: string) => /\sdisabled(=|\s|>)/.test(tag)
const isChecked = (html: string, id: string) => openingTag(html, id).includes('aria-checked="true"')
const alerts = (html: string) => [...html.matchAll(/<p[^>]*role="alert"[^>]*>(.*?)<\/p>/gs)].map((match) => match[1] ?? '')
const chooseLevel = (group: GroupProps | undefined, value: string) => (group?.onValueChange as ((next: string) => void) | undefined)?.(value)
const notice = (html: string) => /<p[^>]*data-testid="gemini-privacy-notice"[^>]*>(.*?)<\/p>/s.exec(html)?.[1]
const modelList = (mode: GeminiModelList['mode'], ids: string[], defaultModelId: string | null): GeminiModelList => ({
  mode,
  models: ids.map((id) => ({ id, displayName: `Name of ${id}` })),
  defaultModelId
})
const MODES = ['live', 'dictation', 'replies'] as const

// A server render never re-runs effects, so a re-render is simulated: run the ones whose dependencies changed since `before`.
const sameDeps = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => a?.length === b?.length && (a ?? []).every((dep, i) => Object.is(dep, b?.[i]))
const snapshotDeps = () => [...mocks.effectDeps]
const runChangedEffects = (before: (readonly unknown[])[]) =>
  mocks.effects.forEach((effect, i) => {
    if (!sameDeps(before[i], mocks.effectDeps[i])) effect()
  })
const textOf = (html: string, id: string) => new RegExp(`<p[^>]*\\bid="${id}"[^>]*>(.*?)</p>`, 's').exec(html)?.[1]

beforeEach(() => vi.clearAllMocks())

describe('Gemini key field (#2931, FR-003, US1/AC1-4)', () => {
  it('not_set_shows_a_masked_labelled_empty_input_with_a_labelled_reveal_toggle_and_no_replace_or_clear', () => {
    const html = render({ keySet: false })
    const input = openingTag(html, 'gemini-key-input')
    expect(input).toContain('type="password"')
    expect(input).toContain('aria-labelledby="gemini-key-label"')
    expect(input).toContain('value=""')
    expect(html).toMatch(/<label[^>]*id="gemini-key-label"[^>]*>Gemini API key<\/label>/)
    expect(input).toContain('placeholder="Paste your key"')
    const reveal = /<button[^>]*aria-label="Show secret"[^>]*>/.exec(html)?.[0] ?? ''
    expect(reveal).toContain('aria-pressed="false"')
    expect(html).toContain('Key not set')
    expect(html).not.toContain('Replace key')
    expect(html).not.toContain('Clear key')
    expect(html).not.toContain('Save key')
  })

  it('set_says_so_offers_replace_and_clear_and_never_renders_a_key_value', () => {
    const html = render({ keySet: true })
    expect(html).toContain('Key set')
    expect(html).toContain('Replace key')
    expect(html).toContain('Clear key')
    expect(openingTag(html, 'gemini-key-input')).toContain('value=""')
    expect(openingTag(html, 'gemini-key-input')).toContain('placeholder="Paste a new key to replace it"')
  })

  it('says_it_is_checking_until_the_first_status_read_and_offers_no_clear_yet', () => {
    const html = render({ keySet: null })
    expect(html).toContain('Checking the key')
    expect(html).not.toContain('Clear key')
  })

  it('a_failed_status_read_reads_as_an_alert_with_an_Error_prefix_and_the_status_says_it_is_unknown', () => {
    const html = render({ keyStatusError: { code: 'keystore_unavailable', message: 'raw backend text' } })
    const alert = alerts(html).find((inner) => inner.includes('Windows Credential Manager is unavailable.'))
    expect(alert).toContain('Error: ')
    expect(html).toContain('Key status unknown')
    expect(html).not.toContain('raw backend text')
  })

  it('a_failed_status_read_beside_a_known_key_reads_unknown_not_set', () => {
    const html = render({ keySet: true, keyStatusError: { code: 'keystore_unavailable', message: 'x' } })
    expect(html).toContain('Key status unknown')
    expect(html).not.toContain('Key set')
  })

  it('a_rejected_key_shows_only_the_rejection_and_keeps_the_known_status', () => {
    const html = render({ keySet: false, keyError: { code: 'gemini_invalid_key', message: 'x' } })
    expect(alerts(html).filter((inner) => inner.includes('Google rejected the Gemini API key.'))).toHaveLength(1)
    expect(html).not.toContain('Key status unknown')
    expect(html).toContain('Key not set')
  })

  it('asks_for_the_status_on_mount_and_lists_models_only_once_a_key_is_known_to_be_set', () => {
    for (const keySet of [null, false] as const) {
      render({ keySet })
      for (const effect of mocks.effects) effect()
      expect(mocks.refreshKeyStatus).toHaveBeenCalled()
      expect(mocks.loadModels).not.toHaveBeenCalled()
      vi.clearAllMocks()
    }
    render({ keySet: true })
    for (const effect of mocks.effects) effect()
    expect(mocks.loadModels.mock.calls.map(([mode]) => mode).sort()).toEqual([...MODES].sort())
  })

  it('lists_models_again_when_a_key_is_replaced_though_it_stays_set', () => {
    render({ keySet: true, keyEpoch: 0 })
    const before = snapshotDeps()
    render({ keySet: true, keyEpoch: 1 })
    runChangedEffects(before)
    expect(mocks.loadModels.mock.calls.map(([mode]) => mode).sort()).toEqual([...MODES].sort())
    expect(mocks.refreshKeyStatus).not.toHaveBeenCalled()
  })

  it('does_not_list_models_again_on_a_re_render_with_the_same_key', () => {
    render({ keySet: true, keyEpoch: 2 })
    const before = snapshotDeps()
    render({ keySet: true, keyEpoch: 2 })
    runChangedEffects(before)
    expect(mocks.loadModels).not.toHaveBeenCalled()
  })

  it('does_not_list_models_once_the_key_is_cleared', () => {
    render({ keySet: true, keyEpoch: 0 })
    const before = snapshotDeps()
    render({ keySet: false, keyEpoch: 1 })
    runChangedEffects(before)
    expect(mocks.loadModels).not.toHaveBeenCalled()
  })
})

describe('Provider choice per mode (#2931, FR-004, FR-005, US2/AC1-3)', () => {
  it('with_no_key_every_gemini_option_is_disabled_and_every_mode_says_why', () => {
    const html = render({ keySet: false })
    for (const mode of MODES) {
      expect(isDisabled(openingTag(html, `gemini-provider-${mode}-gemini`))).toBe(true)
      expect(isDisabled(openingTag(html, `gemini-provider-${mode}-local`))).toBe(false)
      expect(isChecked(html, `gemini-provider-${mode}-local`)).toBe(true)
    }
    expect(html.split('Add a Gemini API key first.')).toHaveLength(MODES.length + 1)
  })

  it('with_a_key_the_options_are_enabled_and_the_reason_is_gone', () => {
    const html = render({ keySet: true })
    for (const mode of MODES) expect(isDisabled(openingTag(html, `gemini-provider-${mode}-gemini`))).toBe(false)
    expect(html).not.toContain('Add a Gemini API key first.')
  })

  it('an_unset_mode_shows_Gemini_once_a_key_exists', () => {
    const html = render({ keySet: true })
    for (const mode of MODES) {
      expect(isChecked(html, `gemini-provider-${mode}-gemini`)).toBe(true)
      expect(isChecked(html, `gemini-provider-${mode}-local`)).toBe(false)
    }
  })

  it('a_saved_Local_stays_Local_with_a_key_and_a_saved_Gemini_stays_Gemini_in_its_own_mode_only', () => {
    const html = render({ keySet: true, settings: { voiceLiveProvider: 'local', voiceDictationProvider: 'gemini' } })
    expect(isChecked(html, 'gemini-provider-live-local')).toBe(true)
    expect(isChecked(html, 'gemini-provider-live-gemini')).toBe(false)
    expect(isChecked(html, 'gemini-provider-dictation-gemini')).toBe(true)
    expect(isChecked(html, 'gemini-provider-replies-gemini')).toBe(true)
  })

  it('ties_the_no_key_reason_to_each_modes_toggle_group_and_drops_the_link_once_a_key_exists', () => {
    const groupFor = (mode: string) => mocks.groups.find((group) => group['aria-labelledby'] === `gemini-provider-${mode}-label`)
    const noKey = render({ keySet: false })
    for (const mode of MODES) {
      const describedBy = groupFor(mode)?.['aria-describedby']
      expect(describedBy).toBe(`gemini-provider-${mode}-description gemini-provider-${mode}-no-key`)
      for (const id of describedBy?.split(' ') ?? []) expect(openingTag(noKey, id)).not.toBe('')
      expect(textOf(noKey, `gemini-provider-${mode}-no-key`)).toBe('Add a Gemini API key first.')
    }
    const withKey = render({ keySet: true })
    for (const mode of MODES) {
      expect(groupFor(mode)?.['aria-describedby']).toBe(`gemini-provider-${mode}-description`)
      expect(openingTag(withKey, `gemini-provider-${mode}-no-key`)).toBe('')
    }
  })
})

describe('Model picker (#2931, FR-007, FR-008, SC-004, US3)', () => {
  const live = (ids: string[], defaultModelId: string | null) => ({ live: modelList('live', ids, defaultModelId) })
  const pickerFor = (label: string) => mocks.selects.find((select) => select.label === label)!

  it('lists_whatever_the_API_returned_so_a_new_model_needs_no_code_change', () => {
    render({ models: live(['gemini-4-live', 'gemini-7-live-preview'], 'gemini-4-live') })
    const picker = pickerFor('Live conversation Gemini model')
    expect(picker.options).toEqual(['gemini-4-live', 'gemini-7-live-preview'])
    expect(picker.optionLabel?.('gemini-7-live-preview')).toBe('Name of gemini-7-live-preview')
  })

  it('an_unset_model_reads_as_the_default_and_names_the_flagship_gemini_4_live_when_it_is_listed', () => {
    render({ models: live(['gemini-3-live', 'gemini-4-live'], 'gemini-4-live') })
    const picker = pickerFor('Live conversation Gemini model')
    expect(picker.value).toBeNull()
    expect(picker.anyLabel).toBe('Default (Name of gemini-4-live)')
  })

  it('without_a_list_yet_the_default_is_unnamed_and_there_are_no_options', () => {
    render({ models: {} })
    const picker = pickerFor('Live conversation Gemini model')
    expect(picker.anyLabel).toBe('Default')
    expect(picker.options).toEqual([])
  })

  it('a_saved_model_Google_no_longer_lists_stays_selectable_and_says_so', () => {
    render({ settings: { voiceLiveModel: 'gemini-2-live' }, models: live(['gemini-4-live'], 'gemini-4-live') })
    const picker = pickerFor('Live conversation Gemini model')
    expect(picker.value).toBe('gemini-2-live')
    expect(picker.options).toEqual(['gemini-2-live', 'gemini-4-live'])
    expect(picker.optionLabel?.('gemini-2-live')).toBe('gemini-2-live (no longer listed)')
    expect(picker.optionLabel?.('gemini-4-live')).toBe('Name of gemini-4-live')
  })

  it('a_saved_listed_model_is_not_flagged', () => {
    render({ settings: { voiceLiveModel: 'gemini-4-live' }, models: live(['gemini-4-live'], null) })
    const picker = pickerFor('Live conversation Gemini model')
    expect(picker.options).toEqual(['gemini-4-live'])
    expect(picker.optionLabel?.('gemini-4-live')).toBe('Name of gemini-4-live')
  })

  it('marks_only_the_newest_dictation_model_with_the_shared_Latest_marker', () => {
    const dictation: GeminiModelList = {
      mode: 'dictation',
      models: [
        { id: 'gemini-3.5-transcribe', displayName: 'Old' },
        { id: 'gemini-transcribe-1', displayName: 'New', latest: true }
      ],
      defaultModelId: 'gemini-transcribe-1'
    }
    render({ models: { dictation } })
    const picker = pickerFor('Dictation Gemini model')
    const marker = (option: string) => renderToStaticMarkup(createElement('span', null, picker.optionMarker?.(option)))
    expect(marker('gemini-transcribe-1')).toContain('data-recommended-badge')
    expect(marker('gemini-transcribe-1')).toContain('Latest')
    expect(marker('gemini-transcribe-1')).not.toContain('Recommended')
    expect(marker('gemini-3.5-transcribe')).not.toContain('data-recommended-badge')
  })

  it('a_saved_unlisted_dictation_model_keeps_its_no_longer_listed_label_and_no_marker', () => {
    const dictation: GeminiModelList = { mode: 'dictation', models: [{ id: 'gemini-transcribe-1', displayName: 'New', latest: true }], defaultModelId: null }
    render({ settings: { voiceDictationModel: 'gemini-2-old' }, models: { dictation } })
    const picker = pickerFor('Dictation Gemini model')
    expect(picker.optionLabel?.('gemini-2-old')).toBe('gemini-2-old (no longer listed)')
    expect(picker.optionMarker?.('gemini-2-old')).toBeNull()
  })

  it('an_empty_list_says_no_speech_models_were_reported_without_an_error_and_keeps_the_saved_model', () => {
    const html = render({ settings: { voiceLiveModel: 'gemini-4-live' }, models: { live: modelList('live', [], null) } })
    expect(textOf(html, 'gemini-provider-live-no-models')).toBe('No speech models were reported for this key')
    expect(alerts(html).some((inner) => inner.includes('No speech models'))).toBe(false)
    expect(pickerFor('Live conversation Gemini model').value).toBe('gemini-4-live')
  })

  it('shows_no_empty_state_before_the_list_loads_or_when_models_exist_or_the_mode_is_on_Local', () => {
    expect(render({ models: {} })).not.toContain('No speech models')
    expect(render({ models: live(['gemini-4-live'], null) })).not.toContain('No speech models')
    expect(render({ settings: { voiceLiveProvider: 'local' }, models: { live: modelList('live', [], null) } })).not.toContain('No speech models')
  })

  it('a_failed_refresh_keeps_the_last_known_list_and_shows_the_error_inline', () => {
    const html = render({ models: live(['gemini-4-live'], 'gemini-4-live'), errors: { live: { code: 'gemini_offline', message: 'x' } } })
    expect(pickerFor('Live conversation Gemini model').options).toEqual(['gemini-4-live'])
    expect(alerts(html).some((inner) => inner.includes('Could not reach Google. Check your connection.'))).toBe(true)
  })

  it('hides_the_model_error_when_that_mode_is_on_Local', () => {
    const html = render({ settings: { voiceLiveProvider: 'local' }, errors: { live: { code: 'gemini_offline', message: 'x' } } })
    expect(html).not.toContain('Could not reach Google.')
    expect(html).not.toContain('Use local this time')
  })

  it('shows_a_failed_settings_save_inline_in_its_own_mode_row', () => {
    const html = render({ settingsErrors: { replies: { code: 'invalid-argument' as IpcErrorCode, message: 'Could not save that.' } } })
    expect(alerts(html)).toEqual(expect.arrayContaining([expect.stringContaining('Could not save that.')]))
  })

  it('shows_a_refused_switch_to_Gemini_in_the_mode_row_although_the_provider_stays_Local', () => {
    const html = render({ settings: { voiceDictationProvider: 'local' }, settingsErrors: { dictation: { code: 'gemini_missing_key', message: 'x' } } })
    expect(alerts(html).filter((inner) => inner.includes('Add a Gemini API key in Settings.'))).toHaveLength(1)
    expect(html).not.toContain('Use local this time')
  })

  it('shows_a_picker_only_for_modes_on_Gemini', () => {
    render({ settings: { voiceLiveProvider: 'local', voiceDictationProvider: 'local' } })
    expect(mocks.selects.map((select) => select.label)).toEqual(['Live voice', 'Spoken replies Gemini model'])
  })
})

describe('Live thinking level (#2931, FR-010, US4/AC1)', () => {
  const thinkingGroup = () => mocks.groups.find((group) => group['aria-labelledby'] === 'gemini-thinking-label')

  it('lists_Minimal_Low_Medium_High_in_order_with_Minimal_selected_by_default', () => {
    const html = render({ keySet: true })
    const order = ['minimal', 'low', 'medium', 'high'].map((level) => html.indexOf(`id="gemini-thinking-${level}"`))
    expect(order.every((index) => index > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    for (const label of ['Minimal', 'Low', 'Medium', 'High']) expect(html).toContain(`>${label}</button>`)
    expect(thinkingGroup()?.value).toBe('minimal')
  })

  it('shows_the_saved_level', () => {
    render({ keySet: true, settings: { voiceLiveThinkingLevel: 'high' } })
    expect(thinkingGroup()?.value).toBe('high')
  })

  it.each([
    ['Live is Local', { voiceLiveProvider: 'local' }, true],
    ['only Dictation uses Gemini', { voiceLiveProvider: 'local', voiceDictationProvider: 'gemini' }, true],
    ['there is no key', {}, false]
  ])('is_disabled_and_tied_to_its_reason_when_%s', (_name, settings, keySet) => {
    const html = render({ settings, keySet })
    expect(thinkingGroup()?.disabled).toBe(true)
    expect(isDisabled(openingTag(html, 'gemini-thinking-high'))).toBe(true)
    expect(thinkingGroup()?.['aria-describedby']).toBe('gemini-thinking-description gemini-thinking-note')
    expect(textOf(html, 'gemini-thinking-note')).toBe('Available when Live conversation uses Gemini')
  })

  it('is_enabled_and_unexplained_when_Live_uses_Gemini', () => {
    const html = render({ keySet: true })
    expect(thinkingGroup()?.disabled).toBe(false)
    expect(isDisabled(openingTag(html, 'gemini-thinking-high'))).toBe(false)
    expect(thinkingGroup()?.['aria-describedby']).toBe('gemini-thinking-description')
    expect(openingTag(html, 'gemini-thinking-note')).toBe('')
  })

  it.each(['minimal', 'low', 'medium', 'high'])('saves_a_chosen_%s_level_as_that_lowercase_value', (level) => {
    render({ keySet: true })
    chooseLevel(thinkingGroup(), level)
    expect(mocks.setThinkingLevel).toHaveBeenCalledExactlyOnceWith(level)
  })

  it.each(['', 'ultra', 'High'])('ignores_%j_because_it_is_not_one_of_the_four_levels', (value) => {
    render({ keySet: true })
    chooseLevel(thinkingGroup(), value)
    expect(mocks.setThinkingLevel).not.toHaveBeenCalled()
  })
})

describe('Live voice row (#2504, FR-U01, T330)', () => {
  const voicePicker = () => mocks.selects.find((select) => select.label === 'Live voice')!

  it('sits_directly_after_the_thinking_row', () => {
    const html = render()
    const voice = html.indexOf('id="gemini-live-voice-label"')
    expect(voice).toBeGreaterThan(html.indexOf('id="gemini-thinking-high"'))
    expect(voice).toBeLessThan(html.indexOf('id="gemini-provider-dictation-local"'))
  })

  it('is_enabled_and_unexplained_when_Live_uses_Gemini', () => {
    const html = render()
    expect(voicePicker().disabled).toBe(false)
    expect(voicePicker().describedBy).toBe('gemini-live-voice-description')
    expect(openingTag(html, 'gemini-live-voice-note')).toBe('')
  })

  it.each([
    ['Live is Local', { voiceLiveProvider: 'local' }, true],
    ['there is no key', {}, false]
  ])('is_disabled_with_the_reason_when_%s', (_name, settings, keySet) => {
    const html = render({ settings, keySet })
    expect(voicePicker().disabled).toBe(true)
    expect(voicePicker().describedBy).toBe('gemini-live-voice-description gemini-live-voice-note')
    expect(html).toContain('Available when Live conversation uses Gemini')
  })

  it('shows_Orus_as_the_default_and_a_saved_voice_as_the_value', () => {
    render()
    expect(voicePicker().value).toBeNull()
    expect(voicePicker().options).not.toContain('Orus')
    render({ settings: { voiceLiveVoice: 'Kore' } })
    expect(voicePicker().value).toBe('Kore')
  })

  it('keeps_a_saved_voice_that_is_not_a_stock_one_selectable', () => {
    render({ settings: { voiceLiveVoice: 'Custom_One' } })
    expect(voicePicker().options[0]).toBe('Custom_One')
  })

  it('saves_a_choice_and_saves_Orus_when_the_default_is_picked', () => {
    render()
    voicePicker().onChange('Puck')
    voicePicker().onChange(null)
    expect(mocks.setLiveVoice.mock.calls).toEqual([['Puck'], ['Orus']])
  })

  it('clears_a_stale_Live_refusal_when_the_voice_changes', () => {
    render({ liveError: { code: 'gemini_voice_rejected', message: 'Gemini does not accept that voice.' } })
    expect(mocks.clearLiveError).not.toHaveBeenCalled()
    voicePicker().onChange('Puck')
    expect(mocks.clearLiveError).toHaveBeenCalledOnce()
    expect(mocks.setLiveVoice).toHaveBeenCalledExactlyOnceWith('Puck')
  })

  it('shows_a_refused_voice_save_inline_on_its_row', () => {
    const html = render({ settingsErrors: { liveVoice: { code: 'invalid-argument' as IpcErrorCode, message: 'Voice not accepted.' } } })
    expect(alerts(html)).toEqual([expect.stringContaining('Voice not accepted.')])
  })

  it('shows_a_gemini_voice_rejected_live_refusal_inline_and_ignores_other_live_errors', () => {
    expect(alerts(render({ liveError: { code: 'gemini_voice_rejected', message: 'Gemini does not accept that voice.' } }))).toEqual([expect.stringContaining('Gemini does not accept that voice.')])
    expect(alerts(render({ liveError: { code: 'gemini_offline', message: 'offline' } }))).toEqual([])
  })
})

describe('Privacy notice (#2931, FR-012, SC-005, US6/AC1)', () => {
  it('names_the_single_mode_on_Gemini_and_links_the_terms_over_https', () => {
    const html = render({ keySet: true, settings: { voiceLiveProvider: 'gemini', voiceDictationProvider: 'local', voiceRepliesProvider: 'local' } })
    const text = notice(html) ?? ''
    expect(text).toContain('Live conversation sends audio and text to Google while set to Gemini.')
    expect(text).not.toContain('Dictation')
    expect(text).toContain(`href="${GEMINI_TERMS_URL}"`)
    expect(text).toContain('How Google uses this data')
  })

  it('names_two_and_three_modes_in_reading_order', () => {
    const two = render({ keySet: true, settings: { voiceLiveProvider: 'local' } })
    expect(notice(two)).toContain('Dictation and Spoken replies send audio and text to Google while set to Gemini.')
    const three = render({ keySet: true })
    expect(notice(three)).toContain('Live conversation, Dictation and Spoken replies send audio and text to Google while set to Gemini.')
  })

  it.each([
    ['every mode is Local', true, { voiceLiveProvider: 'local', voiceDictationProvider: 'local', voiceRepliesProvider: 'local' }],
    ['there is no key and nothing is saved', false, {}]
  ] as const)('is_hidden_when_%s', (_name, keySet, settings) => {
    expect(notice(render({ keySet, settings }))).toBeUndefined()
  })
})

describe('Inline errors (#2931, FR-013, US6/AC2)', () => {
  it.each([
    ['gemini_missing_key', 'Add a Gemini API key in Settings.'],
    ['gemini_invalid_key', 'Google rejected the Gemini API key.'],
    ['gemini_offline', 'Could not reach Google. Check your connection.'],
    ['gemini_rate_limited', 'Gemini is rate limited or out of quota.'],
    ['gemini_error', 'Gemini returned an error.'],
    ['keystore_unavailable', 'Windows Credential Manager is unavailable.']
  ] as const)('%s_renders_plain_text_with_an_Error_prefix_and_a_labelled_use_local_button', (code, text) => {
    const html = render({ keySet: true, errors: { dictation: { code, message: 'raw backend text' } } })
    const alert = alerts(html).find((inner) => inner.includes(text))
    expect(alert).toBeDefined()
    expect(alert).toContain('Error: ')
    expect(html).toMatch(/<button[^>]*aria-label="Use local this time for Dictation"[^>]*>Use local this time<\/button>/)
    expect(html).not.toContain('raw backend text')
  })

  it('an_unknown_code_falls_back_to_the_backend_message', () => {
    const html = render({ errors: { live: { code: 'something_new' as IpcErrorCode, message: 'Backend says hello' } } })
    expect(html).toContain('Backend says hello')
  })

  it('an_error_in_one_mode_adds_the_button_to_that_mode_only', () => {
    const html = render({ errors: { live: { code: 'gemini_error', message: 'x' } } })
    expect(html.split('>Use local this time</button>')).toHaveLength(2)
  })

  it('the_use_local_button_asks_for_one_local_request_in_its_own_mode', () => {
    render({ errors: { dictation: { code: 'gemini_offline', message: 'x' } } })
    const button = mocks.buttons.find((props) => props['aria-label'] === 'Use local this time for Dictation')
    button?.onClick?.({} as never)
    expect(mocks.useLocalThisTime).toHaveBeenCalledExactlyOnceWith('dictation')
  })

  it('after_use_local_this_time_the_row_says_the_next_request_is_local_and_the_error_is_gone', () => {
    const html = render({ errors: {}, localOnce: { live: true } })
    expect(html).toContain('The next request uses Local.')
    expect(html).not.toContain('Use local this time')
  })

  it('a_fresh_error_hides_the_next_request_hint', () => {
    const html = render({ errors: { live: { code: 'gemini_error', message: 'x' } }, localOnce: { live: true } })
    expect(html).not.toContain('The next request uses Local.')
  })

  it('a_mode_error_with_model_status_and_reason_shows_them_after_the_fixed_text', () => {
    const detail = { model: 'gemini-3-flash', status: 503, reason: 'overloaded' }
    const html = render({ errors: { dictation: { code: 'gemini_error', message: 'x', ...detail } }, settingsErrors: { replies: { code: 'gemini_error', message: 'y', ...detail } } })
    const shown = alerts(html).filter((inner) => inner.includes('Gemini returned an error.'))
    expect(shown).toHaveLength(2)
    for (const inner of shown) expect(inner).toMatch(/Gemini returned an error\..*gemini-3-flash.*503.*overloaded/s)
  })

  it('a_mode_error_without_detail_shows_only_the_fixed_text', () => {
    const html = render({ errors: { dictation: { code: 'gemini_error', message: 'x' } } })
    expect(alerts(html).filter((inner) => inner.includes('Gemini returned an error.')).join('')).not.toMatch(/Model|status/)
  })

  describe('with no local model (#3019, FR-P7, FR-E4, US7/AC4)', () => {
    it.each([
      ['live', 'Live conversation', 'stt'],
      ['dictation', 'Dictation', 'stt'],
      ['replies', 'Spoken replies', 'tts']
    ] as const)('%s_swaps_Use_local_this_time_for_a_Download_model_button_that_downloads_its_own_model', (mode, label, kind) => {
      const html = render({ errors: { [mode]: { code: 'gemini_offline', message: 'x' } }, speechModel: 'missing', ttsModel: 'missing' })
      expect(html).not.toContain('Use local this time')
      expect(html).toMatch(new RegExp(`<button[^>]*aria-label="Download model for ${label}"[^>]*>Download model</button>`))
      mocks.buttons.find((props) => props['aria-label'] === `Download model for ${label}`)?.onClick?.({} as never)
      expect(mocks.download).toHaveBeenCalledExactlyOnceWith(kind)
      expect(mocks.useLocalThisTime).not.toHaveBeenCalled()
    })

    it('only_the_model_the_mode_needs_decides_the_action', () => {
      const html = render({ errors: { replies: { code: 'gemini_offline', message: 'x' } }, speechModel: 'missing', ttsModel: 'ready' })
      expect(html).toContain('Use local this time for Spoken replies')
      expect(html).not.toContain('Download model')
    })

    it('the_download_button_reads_Downloading_and_stays_focusable_with_a_no_op_click_while_the_model_downloads', () => {
      const html = render({ errors: { dictation: { code: 'gemini_offline', message: 'x' } }, speechModel: 'downloading' })
      const tag = openingTag(html, 'gemini-fallback-dictation')
      expect(tag).toContain('aria-disabled="true"')
      expect(tag).toContain('aria-busy="true"')
      expect(isDisabled(tag)).toBe(false)
      expect(html).toMatch(/<button[^>]*id="gemini-fallback-dictation"[^>]*>Downloading…<\/button>/)
      mocks.buttons.find((props) => props.id === 'gemini-fallback-dictation')?.onClick?.({} as never)
      expect(mocks.download).not.toHaveBeenCalled()
      expect(mocks.useLocalThisTime).not.toHaveBeenCalled()
    })

    it('verifying_reads_Downloading_too', () => {
      const html = render({ errors: { dictation: { code: 'gemini_offline', message: 'x' } }, speechModel: 'verifying' })
      expect(html).toMatch(/<button[^>]*id="gemini-fallback-dictation"[^>]*>Downloading…<\/button>/)
    })

    it('one_button_with_the_same_id_serves_every_state_so_keyboard_focus_survives_the_swap', () => {
      const errors = { dictation: { code: 'gemini_offline' as const, message: 'x' } }
      const states = ['ready', 'missing', 'downloading', 'verifying', 'ready'].map((speechModel) => render({ errors, speechModel }))
      for (const html of states) expect(html.match(/<button[^>]*id="gemini-fallback-dictation"/g)).toHaveLength(1)
      expect(states.map((html) => openingTag(html, 'gemini-fallback-dictation').includes('aria-busy="true"'))).toEqual([false, false, true, true, false])
      expect(states.map((html) => /id="gemini-fallback-dictation"[^>]*>([^<]*)</.exec(html)?.[1])).toEqual(['Use local this time', 'Download model', 'Downloading…', 'Downloading…', 'Use local this time'])
    })
  })
})
