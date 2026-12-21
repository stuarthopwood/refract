// No jsdom: the section is rendered to a string against stubbed stores. The selects, the audition button, the custom voice form
// and list and the retry button are observed through the props they receive; effects and the announcement state are captured
// because a server render neither runs effects nor keeps state.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OptionSelect as OptionSelectComponent } from '@/components/OptionSelect'
import type { RetryButton as RetryButtonComponent } from '@/components/RetryButton'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { CustomVoice, GeminiVoice } from '../../../shared/gemini-voice'
import type { IpcError } from '../../../shared/ipc'
import type { AuditionButton as AuditionButtonComponent } from './AuditionButton'
import type { CustomVoiceList as CustomVoiceListComponent } from './CustomVoiceList'
import { GeminiVoiceSection } from './GeminiVoiceSection'

type SelectProps = Parameters<typeof OptionSelectComponent>[0]
type RetryProps = Parameters<typeof RetryButtonComponent>[0]
type AuditionProps = Parameters<typeof AuditionButtonComponent>[0]
type ListProps = Parameters<typeof CustomVoiceListComponent>[0]

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  gemini: {} as Record<string, unknown>,
  voice: {} as Record<string, unknown>,
  selects: [] as SelectProps[],
  retries: [] as RetryProps[],
  auditions: [] as AuditionProps[],
  lists: [] as ListProps[],
  forms: [] as Record<string, unknown>[],
  effects: [] as (() => void)[],
  announcements: [] as string[],
  loadVoices: vi.fn(),
  reloadVoices: vi.fn(),
  setLiveVoice: vi.fn(),
  setLiveFallbackVoice: vi.fn(),
  removeCustomVoice: vi.fn(),
  cancelAudition: vi.fn(),
  clearLiveError: vi.fn()
}))

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: object) => unknown) => select({ settings: mocks.settings })
}))
vi.mock('@/state/voice-gemini-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useVoiceGeminiStore: (select: (state: object) => unknown) => select(mocks.gemini)
}))
vi.mock('@/state/voice-store', () => ({
  useVoiceStore: (select: (state: object) => unknown) => select(mocks.voice)
}))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEffect: (effect: () => void) => {
    mocks.effects.push(effect)
  },
  useState: (initial: unknown) => [initial, (next: string) => mocks.announcements.push(next)]
}))
vi.mock('@/components/OptionSelect', () => ({
  OptionSelect: (props: SelectProps) => {
    mocks.selects.push(props)
    return null
  }
}))
vi.mock('@/components/RetryButton', () => ({
  RetryButton: (props: RetryProps) => {
    mocks.retries.push(props)
    return createElement('button', { 'data-retry': props.busy ? 'busy' : 'idle' })
  }
}))
vi.mock('./AuditionButton', () => ({
  AuditionButton: (props: AuditionProps) => {
    mocks.auditions.push(props)
    return null
  }
}))
vi.mock('./CustomVoiceForm', () => ({
  CustomVoiceForm: (props: Record<string, unknown>) => {
    mocks.forms.push(props)
    return null
  }
}))
vi.mock('./CustomVoiceList', () => ({
  CustomVoiceList: (props: ListProps) => {
    mocks.lists.push(props)
    return null
  }
}))

const stock = (id: string): GeminiVoice => ({ id, displayName: id, descriptor: null, stock: true })
const customListed = (id: string): GeminiVoice => ({ id, displayName: 'Mine', descriptor: null, stock: false })
const mine: CustomVoice = { id: 'voice_abc', displayName: 'Mine', status: 'checked' }
const other: CustomVoice = { id: 'voice_def', displayName: 'Other', status: 'notChecked' }

interface Scene {
  settings?: Record<string, unknown>
  keySet?: boolean | null
  voices?: GeminiVoice[] | null
  loadState?: 'loading' | 'ready' | 'failed' | 'no-key'
  voicesError?: IpcError | null
  settingsErrors?: Record<string, IpcError>
  auditionError?: IpcError | null
  liveGemini?: boolean
}

function render({ settings = {}, keySet = true, voices = [stock('Orus'), stock('Kore')], loadState = 'ready', voicesError = null, settingsErrors = {}, auditionError = null, liveGemini = true }: Scene = {}): string {
  mocks.settings = settings
  mocks.gemini = {
    keySet,
    voices,
    loadState,
    voicesError,
    settingsErrors,
    auditionError,
    cancelAudition: mocks.cancelAudition,
    loadVoices: mocks.loadVoices,
    reloadVoices: mocks.reloadVoices,
    setLiveVoice: mocks.setLiveVoice,
    setLiveFallbackVoice: mocks.setLiveFallbackVoice,
    removeCustomVoice: mocks.removeCustomVoice
  }
  mocks.voice = { liveError: null, clearLiveError: mocks.clearLiveError }
  for (const recorded of [mocks.selects, mocks.retries, mocks.auditions, mocks.lists, mocks.forms, mocks.effects, mocks.announcements]) recorded.length = 0
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(GeminiVoiceSection, { liveGemini }) as ReactElement))
}

const pickerSelect = () => mocks.selects.find((select) => select.label === 'Gemini voice')
const fallbackSelect = () => mocks.selects.find((select) => select.label === 'Live fallback voice')
const customScene = { settings: { voiceLiveVoice: 'voice_abc', voiceGeminiCustomVoices: [mine] }, voices: [stock('Orus'), stock('Kore'), customListed('voice_abc')] }

beforeEach(() => vi.clearAllMocks())

describe('Live fallback menu (#3046, FR-011.4)', () => {
  it('lists_only_the_stock_voices_with_no_custom_id_and_no_any_entry_beside_a_custom_main_voice', () => {
    render(customScene)
    const fallback = fallbackSelect()
    expect(fallback?.options).toEqual(['Orus', 'Kore'])
    expect(fallback?.options).not.toContain('voice_abc')
    expect(fallback?.groups).toBeUndefined()
    expect(fallback?.anyLabel).toBeUndefined()
  })

  it('still_offers_the_custom_voice_in_the_main_picker_under_its_own_group', () => {
    render(customScene)
    expect(pickerSelect()?.options).toEqual(['Orus', 'Kore'])
    expect(pickerSelect()?.groups).toEqual([{ label: 'Your custom voices', options: ['voice_abc'] }])
    expect(pickerSelect()?.anyLabel).toBeUndefined()
  })

  it('is_absent_while_the_main_voice_is_a_stock_voice', () => {
    const html = render({ settings: { voiceLiveVoice: 'Kore', voiceGeminiCustomVoices: [mine] } })
    expect(fallbackSelect()).toBeUndefined()
    expect(html).not.toContain('gemini-live-fallback')
  })

  it('is_absent_for_an_unset_main_voice_which_reads_as_Orus', () => {
    render({})
    expect(fallbackSelect()).toBeUndefined()
  })

  it('is_enabled_and_unexplained_when_Live_uses_Gemini', () => {
    const html = render(customScene)
    expect(fallbackSelect()?.ariaDisabled).toBe(false)
    expect(html).not.toContain('Available when Live conversation uses Gemini')
    expect(fallbackSelect()?.describedBy).toBe('gemini-live-fallback-description gemini-live-fallback-custom-note')
  })

  it('is_disabled_and_tied_to_its_hint_when_Live_is_not_on_Gemini', () => {
    const html = render({ ...customScene, liveGemini: false })
    expect(fallbackSelect()?.ariaDisabled).toBe(true)
    expect(fallbackSelect()?.disabled).toBeUndefined()
    fallbackSelect()?.onChange('Kore')
    expect(mocks.setLiveFallbackVoice).not.toHaveBeenCalled()
    expect(html).toContain('Available when Live conversation uses Gemini')
    expect(fallbackSelect()?.describedBy).toBe('gemini-live-fallback-description gemini-live-fallback-custom-note gemini-live-fallback-note')
    expect(html).toContain('id="gemini-live-fallback-note"')
  })

  it('names_the_voice_Live_uses_and_saves_a_chosen_fallback_voice', () => {
    const html = render({ ...customScene, settings: { ...customScene.settings, voiceLiveFallbackVoice: 'Kore' } })
    expect(html).toContain("Live uses Kore; custom voices don&#x27;t work in Live")
    expect(fallbackSelect()?.value).toBe('Kore')
    fallbackSelect()?.onChange('Orus')
    expect(mocks.setLiveFallbackVoice).toHaveBeenCalledExactlyOnceWith('Orus')
  })

  it('shows_a_refused_fallback_save_as_the_hosts_own_sentence', () => {
    const html = render({ ...customScene, settingsErrors: { liveFallbackVoice: { code: 'gemini_voice_rejected', message: 'Pick a stock voice.' } } })
    expect(html).toContain('Pick a stock voice.')
  })
})

describe('A custom main voice is announced and described (#3046, FR-011.4)', () => {
  const status = (html: string) => /<div role="status" class="sr-only">([^<]*)<\/div>/.exec(html)?.[1]
  const textOf = (html: string, id: string) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? ''
  const describedText = (html: string, describedBy: string | undefined) => (describedBy ?? '').split(' ').map((id) => textOf(html, id)).join(' ')

  it('says_which_custom_voice_is_selected_and_what_Live_uses_instead_in_the_status_region', () => {
    expect(status(render(customScene))).toBe('Mine is selected. Live uses Orus; custom voices don&#x27;t work in Live')
  })

  it('names_the_chosen_fallback_voice_in_that_status', () => {
    const scene = { ...customScene, settings: { ...customScene.settings, voiceLiveFallbackVoice: 'Kore' } }
    expect(status(render(scene))).toBe('Mine is selected. Live uses Kore; custom voices don&#x27;t work in Live')
  })

  it('keeps_the_status_region_empty_for_a_stock_voice', () => {
    expect(status(render({ settings: { voiceLiveVoice: 'Kore', voiceGeminiCustomVoices: [mine] } }))).toBe('')
  })

  it('points_both_pickers_at_text_that_names_the_custom_voice', () => {
    const html = render(customScene)
    expect(describedText(html, pickerSelect()?.describedBy)).toContain('Mine')
    expect(describedText(html, pickerSelect()?.describedBy)).toContain('Applies to the next conversation.')
    expect(describedText(html, fallbackSelect()?.describedBy)).toContain('Mine')
  })

  it('points_the_main_picker_only_at_its_own_description_for_a_stock_voice', () => {
    render({ settings: { voiceLiveVoice: 'Kore', voiceGeminiCustomVoices: [mine] } })
    expect(pickerSelect()?.describedBy).toBe('gemini-voice-description')
  })

  it('choosing_a_voice_clears_a_stale_removal_announcement_and_only_saves_it', () => {
    render({})
    pickerSelect()?.onChange('voice_abc')
    expect(mocks.announcements).toEqual([''])
    expect(mocks.setLiveVoice).toHaveBeenCalledExactlyOnceWith('voice_abc')
    expect(mocks.cancelAudition).toHaveBeenCalledOnce()
  })

  it('keeps_the_main_picker_ahead_of_the_fallback_row_so_showing_or_hiding_it_never_remounts_the_focused_picker', () => {
    render({ settings: { voiceLiveVoice: 'Kore', voiceGeminiCustomVoices: [mine] } })
    expect(mocks.selects.map((select) => select.label)).toEqual(['Gemini voice'])
    render(customScene)
    expect(mocks.selects.map((select) => select.label)).toEqual(['Gemini voice', 'Live fallback voice'])
  })
})

describe('Voice list states (#3046, FR-011.2)', () => {
  it('with_no_key_says_to_add_one_and_offers_a_retry_that_reloads_the_list', () => {
    const html = render({ keySet: false, voices: null, loadState: 'no-key' })
    expect(html).toContain('Add a Gemini key to list voices')
    expect(mocks.retries).toHaveLength(1)
    mocks.retries[0]?.onRetry()
    expect(mocks.reloadVoices).toHaveBeenCalledOnce()
  })

  it('a_known_missing_key_wins_over_a_stale_ready_state', () => {
    expect(render({ keySet: false, loadState: 'ready' })).toContain('Add a Gemini key to list voices')
  })

  it('a_failed_fetch_shows_the_typed_error_text_not_the_raw_message_and_a_retry_that_reloads_the_list', () => {
    const html = render({ voices: null, loadState: 'failed', voicesError: { code: 'gemini_offline', message: 'raw backend text' } })
    expect(html).toContain('Could not reach Google. Check your connection.')
    expect(html).not.toContain('raw backend text')
    expect(html).not.toContain('Add a Gemini key to list voices')
    mocks.retries[0]?.onRetry()
    expect(mocks.reloadVoices).toHaveBeenCalledOnce()
  })

  it('while_loading_it_says_so_and_the_retry_is_busy', () => {
    const html = render({ voices: null, loadState: 'loading' })
    expect(html).toContain('Loading voices...')
    expect(mocks.retries[0]?.busy).toBe(true)
  })

  it('a_loaded_list_shows_no_state_line_and_no_retry', () => {
    const html = render({})
    expect(mocks.retries).toHaveLength(0)
    expect(html).not.toContain('Loading voices')
    expect(html).not.toContain('Add a Gemini key')
  })

  it('loads_the_list_on_mount', () => {
    render({})
    for (const effect of mocks.effects) effect()
    expect(mocks.loadVoices).toHaveBeenCalledOnce()
  })
})

describe('A saved voice the list lacks (#3046, FR-011.3)', () => {
  it('stays_selected_first_and_reads_not_available_with_a_notice_once_the_list_has_loaded', () => {
    const html = render({ settings: { voiceLiveVoice: 'Ghost' } })
    const picker = pickerSelect()
    expect(picker?.value).toBe('Ghost')
    expect(picker?.options[0]).toBe('Ghost')
    expect(picker?.optionLabel?.('Ghost')).toBe('Ghost (not available)')
    expect(html).toMatch(/<p[^>]*data-tone="notice"[^>]*>Ghost is not available\. It stays selected until you pick another voice\.<\/p>/)
    expect(mocks.setLiveVoice).not.toHaveBeenCalled()
  })

  it('is_not_judged_before_the_list_has_loaded', () => {
    const html = render({ settings: { voiceLiveVoice: 'Ghost' }, voices: null, loadState: 'loading' })
    expect(pickerSelect()?.optionLabel?.('Ghost')).toBe('Ghost')
    expect(html).not.toContain('is not available')
  })

  it('does_not_flag_a_voice_the_list_holds', () => {
    const html = render({ settings: { voiceLiveVoice: 'Kore' } })
    expect(pickerSelect()?.optionLabel?.('Kore')).toBe('Kore')
    expect(html).not.toContain('is not available')
  })
})

describe('A hand-edited voicekey_ main voice (#3046)', () => {
  const secret = 'voicekey_secret123'
  const scene = { settings: { voiceLiveVoice: secret, voiceGeminiCustomVoices: [mine] } }
  const textOf = (html: string, id: string) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? ''

  it('never_shows_the_value_in_the_text_the_labels_the_descriptions_or_the_status_region', () => {
    const html = render(scene)
    const picker = pickerSelect()
    const described = (picker?.describedBy ?? '').split(' ').map((id) => textOf(html, id))
    const labels = [picker?.label, ...(picker?.options ?? []).map((id) => picker?.optionLabel?.(id)), mocks.auditions[0]?.voiceName]
    expect(html).not.toContain(secret)
    expect(JSON.stringify([labels, described])).not.toContain(secret)
    expect(/<div role="status" class="sr-only">([^<]*)<\/div>/.exec(html)?.[1]).toBe('')
    expect(picker?.optionLabel?.('__invalid_voice__')).toBe('Invalid voice')
  })

  it('hands_the_pickers_only_the_placeholder_id_so_a_form_control_never_mirrors_the_value_into_the_page', () => {
    render(scene)
    const picker = pickerSelect()
    expect(JSON.stringify([picker?.value, picker?.options, picker?.groups])).not.toContain(secret)
    expect(picker?.options).toContain('__invalid_voice__')
    pickerSelect()?.onChange('__invalid_voice__')
    expect(mocks.setLiveVoice).not.toHaveBeenCalled()
    expect(mocks.cancelAudition).not.toHaveBeenCalled()
  })

  it('hands_the_fallback_picker_the_placeholder_for_a_voicekey_fallback', () => {
    render({ ...customScene, settings: { ...customScene.settings, voiceLiveFallbackVoice: secret } })
    const fallback = fallbackSelect()
    expect(JSON.stringify([fallback?.value, fallback?.options])).not.toContain(secret)
    expect(fallback?.value).toBe('__invalid_voice__')
    expect(fallback?.optionLabel?.('__invalid_voice__')).toBe('Invalid voice')
    fallback?.onChange('__invalid_voice__')
    expect(mocks.setLiveFallbackVoice).not.toHaveBeenCalled()
  })

  it('renders_no_fallback_row_and_points_the_picker_only_at_its_own_description', () => {
    const html = render(scene)
    expect(fallbackSelect()).toBeUndefined()
    expect(html).not.toContain('gemini-live-fallback')
    expect(pickerSelect()?.describedBy).toBe('gemini-voice-description')
    expect(pickerSelect()?.groups).toEqual([{ label: 'Your custom voices', options: ['voice_abc'] }])
  })

  it('says_in_a_generic_notice_that_the_saved_voice_is_invalid_and_leaves_the_stored_value_alone', () => {
    for (const state of [{}, { voices: null, loadState: 'loading' as const }]) {
      const html = render({ ...scene, ...state })
      expect(html).toMatch(/<p[^>]*data-tone="notice"[^>]*>The saved voice is invalid\. Choose a voice\.<\/p>/)
      expect(html).not.toContain('is not available')
    }
    expect(pickerSelect()?.value).toBe('__invalid_voice__')
    expect(mocks.setLiveVoice).not.toHaveBeenCalled()
  })

  it('names_a_voicekey_fallback_generically_beside_a_custom_main_voice', () => {
    const html = render({ ...customScene, settings: { ...customScene.settings, voiceLiveFallbackVoice: secret } })
    expect(html).not.toContain(secret)
    expect(html).toContain('Live uses Invalid voice')
    expect(JSON.stringify(fallbackSelect()?.options.map((id) => fallbackSelect()?.optionLabel?.(id)))).not.toContain(secret)
  })

  it('blocks_the_sample_with_the_invalid_note_and_never_hands_the_value_to_the_audition', () => {
    const html = render(scene)
    const audition = mocks.auditions[0]
    expect(audition?.unavailableReasonId).toBe('gemini-voice-invalid-note')
    expect(html).toContain('id="gemini-voice-invalid-note"')
    expect(JSON.stringify(audition)).not.toContain(secret)
  })

  it('blocks_the_sample_for_a_saved_voice_the_loaded_list_lacks_since_the_host_would_play_Orus', () => {
    const html = render({ settings: { voiceLiveVoice: 'Zephyr' } })
    expect(mocks.auditions[0]?.unavailableReasonId).toBe('gemini-voice-unavailable-note')
    expect(html).toContain('id="gemini-voice-unavailable-note"')
  })

  it('does_not_judge_a_saved_voice_before_the_list_loads_so_the_sample_stays_playable', () => {
    render({ settings: { voiceLiveVoice: 'Zephyr' }, voices: null, loadState: 'loading' })
    expect(mocks.auditions[0]?.unavailableReasonId).toBeUndefined()
    expect(mocks.auditions[0]?.voiceId).toBe('Zephyr')
  })
})

describe('Sample playback (#3046, FR-011.6)', () => {
  it('keeps_the_picker_enabled_while_a_sample_plays', () => {
    render({})
    expect(pickerSelect()?.disabled).toBeFalsy()
  })

  it('changing_the_voice_cancels_the_sample_by_id_through_the_store_and_saves_the_new_voice', () => {
    render({})
    pickerSelect()?.onChange('Kore')
    expect(mocks.cancelAudition).toHaveBeenCalledExactlyOnceWith()
    expect(mocks.setLiveVoice).toHaveBeenCalledExactlyOnceWith('Kore')
    expect(mocks.clearLiveError).toHaveBeenCalledOnce()
  })

  it('ignores_a_cleared_choice', () => {
    render({})
    pickerSelect()?.onChange(null)
    expect(mocks.cancelAudition).not.toHaveBeenCalled()
    expect(mocks.setLiveVoice).not.toHaveBeenCalled()
  })

  it('plays_the_selected_voice_by_name', () => {
    render({ settings: { voiceLiveVoice: 'Kore' } })
    expect(mocks.auditions[0]).toMatchObject({ voiceId: 'Kore', voiceName: 'Kore' })
  })
})

describe('Spoken replies on Local (#3046)', () => {
  it('explains_why_the_sample_and_Remove_are_blocked_and_ties_them_to_that_note', () => {
    const html = render({ settings: { voiceRepliesProvider: 'local', voiceGeminiCustomVoices: [mine] } })
    expect(html).toContain('Custom voices and the sample are available when Spoken replies uses Gemini.')
    expect(mocks.auditions[0]?.unavailableReasonId).toBe('gemini-voice-local-note')
    expect(mocks.lists[0]).toMatchObject({ disabled: true, describedBy: 'gemini-voice-local-note' })
    expect(mocks.forms[0]).toMatchObject({ unavailableReasonId: 'gemini-voice-local-note' })
  })

  it('with_no_key_the_sample_points_at_the_add_a_key_note_instead', () => {
    render({ keySet: false, voices: null, loadState: 'no-key', settings: { voiceRepliesProvider: 'gemini' } })
    expect(mocks.auditions[0]?.unavailableReasonId).toBe('gemini-voice-no-key-note')
  })

  it('shows_no_local_note_while_the_key_status_is_unknown_even_when_Replies_is_saved_as_Local', () => {
    const html = render({ keySet: null, voices: null, loadState: 'loading', settings: { voiceRepliesProvider: 'local' } })
    expect(html).not.toContain('Custom voices and the sample are available when Spoken replies uses Gemini.')
    expect(mocks.auditions[0]?.unavailableReasonId).toBeUndefined()
    expect(mocks.lists[0]?.disabled).toBe(false)
  })

  it('shows_no_local_note_on_a_fresh_install_with_no_key_and_points_the_sample_at_the_add_a_key_note', () => {
    const html = render({ keySet: false, voices: null, loadState: 'no-key', settings: {} })
    expect(html).not.toContain('Custom voices and the sample are available when Spoken replies uses Gemini.')
    expect(html).toContain('Add a Gemini key to list voices')
    expect(mocks.auditions[0]?.unavailableReasonId).toBe('gemini-voice-no-key-note')
  })
})

describe('Removing a custom voice (#3046, FR-011.1)', () => {
  const sceneWith = (selected: string | undefined) => ({ settings: { voiceLiveVoice: selected, voiceGeminiCustomVoices: [mine, other] } })

  it('removes_it_through_the_store_and_announces_the_reset_to_Orus_when_it_was_the_selected_voice', async () => {
    mocks.removeCustomVoice.mockResolvedValue(true)
    render(sceneWith('voice_abc'))
    await expect(mocks.lists[0]?.onRemove(mine)).resolves.toBe(true)
    expect(mocks.removeCustomVoice).toHaveBeenCalledExactlyOnceWith('voice_abc')
    expect(mocks.announcements).toEqual(['Removed Mine. The voice is now Orus.'])
  })

  it('announces_only_the_removal_when_another_voice_was_selected', async () => {
    mocks.removeCustomVoice.mockResolvedValue(true)
    render(sceneWith('Kore'))
    await mocks.lists[0]?.onRemove(mine)
    expect(mocks.announcements).toEqual(['Removed Mine.'])
  })

  it('says_nothing_and_reports_false_when_the_store_refuses', async () => {
    mocks.removeCustomVoice.mockResolvedValue(false)
    render(sceneWith('voice_abc'))
    await expect(mocks.lists[0]?.onRemove(mine)).resolves.toBe(false)
    expect(mocks.announcements).toEqual([])
  })

  it('hands_the_saved_custom_voices_to_the_list_and_the_form', () => {
    render(sceneWith('Kore'))
    expect(mocks.lists[0]?.voices).toEqual([mine, other])
    expect(mocks.forms[0]?.voices).toEqual([mine, other])
  })
})

describe('Picker hint and errors (#3046, FR-011.7)', () => {
  it('tells_the_user_a_new_voice_applies_to_the_next_conversation', () => {
    expect(render({})).toContain('Applies to the next conversation.')
  })

  it('shows_a_refused_voice_save_as_the_hosts_own_sentence_and_a_failed_sample_as_typed_text', () => {
    const html = render({
      settingsErrors: { liveVoice: { code: 'gemini_voice_rejected', message: 'That voice is not in the list.' } },
      auditionError: { code: 'gemini_offline', message: 'raw' }
    })
    expect(html).toContain('That voice is not in the list.')
    expect(html).toMatch(/<p[^>]*id="gemini-voice-audition-error"[^>]*>[^]*Could not reach Google\. Check your connection\./)
    expect(mocks.auditions[0]?.errorId).toBe('gemini-voice-audition-error')
  })

  it('does_not_point_the_sample_at_an_error_line_when_it_has_not_failed', () => {
    render({})
    expect(mocks.auditions[0]?.errorId).toBeUndefined()
  })
})
