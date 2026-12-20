// No jsdom: the section is rendered to a string and each switch is read through the props the real switch row receives; the style control through the ToggleGroup it renders.
import { createElement, isValidElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import { ToggleGroup } from '@/components/ui/toggle-group'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as VoiceStoreModule from '@/state/voice-store'
import type * as GeminiStoreModule from '@/state/voice-gemini-store'
import { VOICE_CREDIT, VoiceSection } from './VoiceSection'

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  voice: {} as Record<string, unknown>,
  setVoiceInputEnabled: vi.fn(),
  setVoiceSendOnRelease: vi.fn(),
  setVoiceRecordingStyle: vi.fn(),
  keySet: null as boolean | null,
  keyStatusError: null as { code: string; message: string } | null,
  rows: [] as { id: string; label: string; checked: boolean; disabled?: boolean; note?: unknown; onCheckedChange: (checked: boolean) => void }[]
}))

// A server render reads zustand's initial state, so setState would never reach the component.
vi.mock('@/state/voice-gemini-store', async (importOriginal) => {
  const actual = await importOriginal<typeof GeminiStoreModule>()
  return {
    ...actual,
    useVoiceGeminiStore: (select: (state: object) => unknown) => select({ ...actual.useVoiceGeminiStore.getState(), keySet: mocks.keySet, keyStatusError: mocks.keyStatusError })
  }
})

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: object) => unknown) =>
    select({ settings: mocks.settings, setVoiceInputEnabled: mocks.setVoiceInputEnabled, setVoiceSendOnRelease: mocks.setVoiceSendOnRelease, setVoiceRecordingStyle: mocks.setVoiceRecordingStyle, setVoicePushToTalkKey: vi.fn() })
}))
vi.mock('@/state/voice-store', async (importOriginal) => {
  const actual = await importOriginal<typeof VoiceStoreModule>()
  return { selectDictationError: actual.selectDictationError, useVoiceStore: (select: (state: object) => unknown) => select(mocks.voice) }
})
vi.mock('@/components/SettingSwitchRow', async (importOriginal) => {
  const actual = await importOriginal<{ SettingSwitchRow: typeof SettingSwitchRowComponent }>()
  return {
    SettingSwitchRow: (props: Parameters<typeof SettingSwitchRowComponent>[0]) => {
      mocks.rows.push(props)
      return actual.SettingSwitchRow(props)
    }
  }
})

function render(settings: Record<string, unknown>, model: string | null): string {
  mocks.settings = settings
  mocks.voice = { available: true, status: model && { model, downloadedBytes: 0, totalBytes: 800_900_000, freeBytes: 1, recording: null, tts: { model: 'missing', downloadedBytes: 0, totalBytes: 98_337_865, freeBytes: 1, clip: null, speaking: null } }, progress: null, lastError: null }
  mocks.rows.length = 0
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(VoiceSection)))
}

const row = (id: string) => mocks.rows.find((r) => r.id === id)!

type GroupElement = ReactElement<{ onValueChange: (value: string) => void }>

function findGroup(node: ReactNode): GroupElement | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === ToggleGroup) return node as GroupElement
  const { props } = node
  if (typeof props !== 'object' || props === null || !('children' in props)) return undefined
  const children = props.children as ReactNode
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findGroup(child)
    if (found) return found
  }
  return undefined
}

const styleRadios = (html: string) => [...html.matchAll(/<button[^>]*role="radio"[^>]*id="voice-recording-style-([a-z]+)"[^>]*>([^<]*)<\/button>/g)]
const checkedStyles = (html: string) => styleRadios(html).filter((m) => m[0].includes('aria-checked="true"')).map((m) => m[1])

describe('Settings > Voice (#2500, FR-001, FR-009)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.keySet = null
    mocks.keyStatusError = null
  })

  it('renders_the_switches_off_by_default_in_the_order_input_style_key_send', () => {
    const html = render({}, 'missing')
    expect(mocks.rows.map((r) => [r.label, r.checked])).toEqual([
      ['Voice input', false],
      ['Send when recording stops', false]
    ])
    expect(html.indexOf('Voice input')).toBeLessThan(html.indexOf('Recording style'))
    expect(html.indexOf('Recording style')).toBeLessThan(html.indexOf('Dictation key'))
    expect(html.indexOf('Dictation key')).toBeLessThan(html.indexOf('Send when recording stops'))
  })

  describe('recording style', () => {
    it('offers_click_then_hold_with_the_two_labels', () => {
      const html = render({}, 'ready')
      expect(styleRadios(html).map((m) => [m[1], m[2]])).toEqual([
        ['click', 'Click to start and stop'],
        ['hold', 'Hold to talk']
      ])
    })

    it.each([
      ['never_written', {}],
      ['unknown', { voiceRecordingStyle: 'tap' }]
    ])('checks_only_click_when_the_style_is_%s', (_name, settings) => {
      expect(checkedStyles(render(settings, 'ready'))).toEqual(['click'])
    })

    it('checks_only_hold_when_hold_is_saved', () => {
      expect(checkedStyles(render({ voiceRecordingStyle: 'hold' }, 'ready'))).toEqual(['hold'])
    })

    it('writes_the_chosen_style_through_its_setter', () => {
      render({}, 'ready')
      findGroup(VoiceSection())!.props.onValueChange('hold')
      expect(mocks.setVoiceRecordingStyle).toHaveBeenCalledExactlyOnceWith('hold')
    })

    it.each([[''], ['tap']])('writes_nothing_when_the_control_reports_%j', (value) => {
      render({}, 'ready')
      findGroup(VoiceSection())!.props.onValueChange(value)
      expect(mocks.setVoiceRecordingStyle).not.toHaveBeenCalled()
    })

    it('describes_the_key_as_press_once_in_click_mode_and_hold_in_hold_mode', () => {
      const click = render({}, 'ready')
      expect(click).toContain('Press once to start and again to stop. Esc cancels.')
      expect(click).not.toContain('Hold while you speak')
      const hold = render({ voiceRecordingStyle: 'hold' }, 'ready')
      expect(hold).toContain('Hold while you speak')
      expect(hold).not.toContain('Press once to start and again to stop')
    })

    it('labels_the_key_Dictation_key_and_keeps_the_old_name_out', () => {
      const html = render({}, 'ready')
      expect(html).toContain('Dictation key')
      expect(html).not.toContain('Push-to-talk key')
    })

    it('describes_the_recording_style_only_with_the_next_recording_sentence', () => {
      const html = render({}, 'ready')
      expect(html).toMatch(/>A change applies from your next recording\.</)
      expect(html).not.toContain('Click starts and stops a recording')
      expect(html).not.toContain('Hold records only while')
    })

    it('names_the_style_group_after_the_Recording_style_label_and_the_helper_text', () => {
      const html = render({}, 'ready')
      const group = html.match(/<div[^>]*role="radiogroup"[^>]*aria-labelledby="voice-recording-style-label"[^>]*>/)?.[0]
      expect(group).toContain('aria-labelledby="voice-recording-style-label"')
      expect(group).toContain('aria-describedby="voice-recording-style-description"')
      expect(html).toMatch(/id="voice-recording-style-label"[^>]*>Recording style</)
    })

    it('no_longer_says_the_key_is_always_held', () => {
      const html = render({}, 'ready')
      expect(html).not.toContain('by holding a key')
      expect(html).not.toContain('Send on release')
    })
  })

  it.each(['missing', 'downloading', 'corrupt'])('keeps_voice_input_off_and_disabled_while_the_model_is_%s_even_if_the_setting_is_on', (model) => {
    render({ voiceInputEnabled: true }, model)
    expect(row('voice-input')).toMatchObject({ checked: false, disabled: true })
  })

  it('lets_voice_input_be_turned_on_once_the_model_is_ready', () => {
    render({ voiceInputEnabled: true }, 'ready')
    expect(row('voice-input')).toMatchObject({ checked: true, disabled: false })
    row('voice-input').onCheckedChange(false)
    expect(mocks.setVoiceInputEnabled).toHaveBeenCalledWith(false)
  })

  describe('readiness follows the dictation provider (#3019, FR-P2, US7/AC1)', () => {
    it.each([
      ['Gemini is chosen', { voiceDictationProvider: 'gemini' }],
      ['the provider is unset', {}]
    ] as const)('turns_on_with_no_speech_model_and_a_saved_key_when_%s', (_name, provider) => {
      mocks.keySet = true
      render({ voiceInputEnabled: true, ...provider }, 'missing')
      expect(row('voice-input')).toMatchObject({ checked: true, disabled: false, note: undefined })
    })

    it('stays_off_with_the_download_note_for_Local_and_no_speech_model_even_with_a_key', () => {
      mocks.keySet = true
      render({ voiceInputEnabled: true, voiceDictationProvider: 'local' }, 'missing')
      expect(row('voice-input')).toMatchObject({ checked: false, disabled: true, note: 'Download the speech model below to turn this on.' })
    })

    it('stays_off_asking_for_a_key_when_Gemini_is_chosen_without_one', () => {
      mocks.keySet = false
      render({ voiceInputEnabled: true, voiceDictationProvider: 'gemini' }, 'ready')
      expect(row('voice-input')).toMatchObject({ checked: false, disabled: true })
      expect(String(row('voice-input').note)).toContain('Gemini API key')
    })

    it('Gemini_with_a_key_turns_on_while_the_speech_status_has_not_arrived', () => {
      mocks.keySet = true
      render({ voiceInputEnabled: true, voiceDictationProvider: 'gemini' }, null)
      expect(row('voice-input')).toMatchObject({ checked: true, disabled: false })
    })

    it('Gemini_chosen_while_the_key_status_is_unread_says_checking_not_add_a_key', () => {
      mocks.keySet = null
      const html = render({ voiceInputEnabled: true, voiceDictationProvider: 'gemini' }, 'ready')
      expect(row('voice-input')).toMatchObject({ checked: false, disabled: true })
      expect(html).toContain('Checking the Gemini API key…')
      expect(html).not.toContain('Add a Gemini API key below')
    })

    it('a_failed_key_status_read_shows_the_failure_once_with_a_Retry_button', () => {
      mocks.keySet = null
      mocks.keyStatusError = { code: 'keystore_unavailable', message: 'x' }
      const html = render({ voiceInputEnabled: true, voiceDictationProvider: 'gemini' }, 'ready')
      expect(html.split('Couldn&#x27;t check the Gemini API key.')).toHaveLength(2)
      expect(html).not.toContain('Checking the Gemini API key')
      expect(html).not.toContain('Add a Gemini API key below')
      expect(html).toMatch(/<button[^>]*>Retry<\/button>/)
    })

    it('a_saved_Local_choice_shows_the_download_hint_and_never_the_key_failure', () => {
      mocks.keySet = null
      mocks.keyStatusError = { code: 'keystore_unavailable', message: 'x' }
      const html = render({ voiceInputEnabled: true, voiceDictationProvider: 'local' }, 'missing')
      expect(row('voice-input')).toMatchObject({ checked: false, disabled: true, note: 'Download the speech model below to turn this on.' })
      expect(html).not.toContain('Couldn&#x27;t check the Gemini API key.')
      expect(html).not.toMatch(/<button[^>]*>Retry<\/button>/)
    })
  })

  it('writes_send_on_release_through_its_setter', () => {
    render({ voiceSendOnRelease: false }, 'ready')
    row('voice-send-on-release').onCheckedChange(true)
    expect(mocks.setVoiceSendOnRelease).toHaveBeenCalledWith(true)
  })

  it('shows_the_exact_model_credit_with_a_CC_BY_4_link_under_About', () => {
    const html = render({}, 'ready')
    expect(VOICE_CREDIT).toBe('Fluid Speech Pro by FluidVoice. Built on NVIDIA Parakeet TDT 0.6B v3 and Moondream Parakeet Ultra.')
    const about = html.slice(html.indexOf('About'))
    expect(about).toContain(VOICE_CREDIT)
    expect(about).toMatch(/<a [^>]*href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/)
  })
})
