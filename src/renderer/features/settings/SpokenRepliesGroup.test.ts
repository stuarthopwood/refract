// No jsdom: the group is rendered to a string with its two child panels stubbed; the switch is read through the props the real row receives.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import type { Button as ButtonComponent } from '@/components/ui/button'
import { SpokenRepliesGroup, spokenRepliesBlocker } from './SpokenRepliesGroup'

const mocks = vi.hoisted(() => ({
  voice: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  rows: [] as Record<string, unknown>[],
  buttons: [] as Parameters<typeof ButtonComponent>[0][],
  openSettings: vi.fn(),
  keySet: false as boolean | null,
  keyStatusError: null as { code: string; message: string } | null,
  refreshKeyStatus: vi.fn(),
  effects: [] as (() => void)[]
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEffect: (effect: () => void) => {
    mocks.effects.push(effect)
  }
}))
vi.mock('@/state/voice-store', () => ({ useVoiceStore: (select: (state: object) => unknown) => select(mocks.voice) }))
vi.mock('@/state', () => ({ useSettingsStore: (select: (state: object) => unknown) => select(mocks.settings) }))
vi.mock('./VoiceModelPanel', () => ({ VoiceModelPanel: () => null }))
vi.mock('./ReplyClipPicker', () => ({ ReplyClipPicker: () => null }))
vi.mock('./RepliesGeminiVoiceGroup', () => ({ RepliesGeminiVoiceGroup: () => null }))
vi.mock('@/state/view-store', () => ({ useViewStore: { getState: () => ({ openSettings: mocks.openSettings }) } }))
vi.mock('@/state/voice-gemini-store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useVoiceGeminiStore: (select: (state: object) => unknown) => select({ keySet: mocks.keySet, keyStatusError: mocks.keyStatusError, refreshKeyStatus: mocks.refreshKeyStatus })
}))
vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<{ Button: typeof ButtonComponent }>()
  return {
    ...actual,
    Button: (props: Parameters<typeof ButtonComponent>[0]) => {
      mocks.buttons.push(props)
      return actual.Button(props)
    }
  }
})
vi.mock('@/components/SettingSwitchRow', async (importOriginal) => {
  const actual = await importOriginal<{ SettingSwitchRow: typeof SettingSwitchRowComponent }>()
  return {
    SettingSwitchRow: (props: Parameters<typeof SettingSwitchRowComponent>[0]) => {
      mocks.rows.push(props as unknown as Record<string, unknown>)
      return actual.SettingSwitchRow(props)
    }
  }
})

const clip = { name: 'me.wav', bytes: 1 }

function render(model: string | null, hasClip: boolean, enabled?: boolean): string {
  mocks.voice = { available: true, status: model ? { tts: { model, clip: hasClip ? clip : null } } : null }
  mocks.settings = { settings: enabled === undefined ? {} : { voiceRepliesEnabled: enabled }, setVoiceRepliesEnabled: vi.fn() }
  mocks.rows.length = 0
  return renderToStaticMarkup(createElement(SpokenRepliesGroup))
}

describe('Settings > Personal Agent > Spoken replies (#2502, FR-002)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.keyStatusError = null
  })

  it('renders_off_by_default', () => {
    render('ready', true)
    expect(mocks.rows[0]).toMatchObject({ checked: false, disabled: false })
  })

  it('stays_disabled_with_the_model_missing_and_names_the_model', () => {
    const html = render('missing', true)
    expect(mocks.rows[0]).toMatchObject({ disabled: true, checked: false })
    expect(html).toContain('Download the reply voice model below to turn this on.')
  })

  it('turns_on_without_a_clip_because_the_default_voice_downloads_with_the_model', () => {
    render('ready', false, true)
    expect(mocks.rows[0]).toMatchObject({ checked: true, disabled: false, note: undefined })
  })

  it('shows_a_saved_on_setting_as_off_while_the_model_is_missing', () => {
    render('missing', false, true)
    expect(mocks.rows[0]).toMatchObject({ checked: false, disabled: true })
  })

  it('waits_for_a_download_in_progress_and_for_a_status_that_has_not_arrived', () => {
    expect(spokenRepliesBlocker({ available: true, model: 'downloading', readiness: 'tts_model_missing' })).toContain('still downloading')
    expect(spokenRepliesBlocker({ available: true, model: null, readiness: 'tts_model_missing' })).not.toBeNull()
    expect(spokenRepliesBlocker({ available: false, model: 'ready', readiness: 'ready' })).toContain('not available')
  })
})

describe('Spoken replies readiness follows the provider (#3019, FR-P2, US7/AC1)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.keyStatusError = null
  })

  function renderReadiness(keySet: boolean | null, settings: Record<string, unknown>, model: string): string {
    mocks.keySet = keySet
    mocks.voice = { available: true, status: { tts: { model, clip: null } } }
    mocks.settings = { settings, setVoiceRepliesEnabled: vi.fn() }
    mocks.rows.length = 0
    return renderToStaticMarkup(createElement(SpokenRepliesGroup))
  }

  it('Gemini_chosen_with_a_saved_key_enables_the_switch_with_no_local_model_text_and_no_reply_model', () => {
    const html = renderReadiness(true, { voiceRepliesProvider: 'gemini', voiceRepliesEnabled: true }, 'missing')
    expect(mocks.rows[0]).toMatchObject({ disabled: false, checked: true, note: undefined })
    expect(html).not.toContain('Download the reply voice model')
  })

  it('an_unset_provider_with_a_saved_key_follows_the_key_to_Gemini', () => {
    renderReadiness(true, {}, 'missing')
    expect(mocks.rows[0]).toMatchObject({ disabled: false, note: undefined })
  })

  it('Local_with_a_key_and_no_reply_model_stays_disabled_with_the_download_text', () => {
    const html = renderReadiness(true, { voiceRepliesProvider: 'local', voiceRepliesEnabled: true }, 'missing')
    expect(mocks.rows[0]).toMatchObject({ disabled: true, checked: false })
    expect(html).toContain('Download the reply voice model below to turn this on.')
  })

  it('Gemini_chosen_without_a_key_is_blocked_by_the_key_not_by_a_download', () => {
    const html = renderReadiness(false, { voiceRepliesProvider: 'gemini' }, 'ready')
    expect(mocks.rows[0]).toMatchObject({ disabled: true, checked: false })
    expect(html).toContain('Add a Gemini API key')
    expect(html).not.toContain('Download the reply voice model')
  })

  it('Gemini_while_the_key_status_is_unknown_is_not_ready_and_does_not_ask_for_a_key', () => {
    const html = renderReadiness(null, { voiceRepliesProvider: 'gemini' }, 'ready')
    expect(mocks.rows[0]).toMatchObject({ disabled: true })
    expect(html).not.toContain('Add a Gemini API key')
    expect(html).toContain('Checking the Gemini API key…')
  })

  it('a_failed_key_status_read_shows_the_failure_once_on_the_card_with_Retry_and_keeps_the_Provider_row_neutral', () => {
    mocks.keyStatusError = { code: 'keystore_unavailable', message: 'x' }
    const html = renderReadiness(null, { voiceRepliesProvider: 'gemini' }, 'ready')
    expect(html.split('Couldn&#x27;t check the Gemini API key.')).toHaveLength(2)
    expect(html).toContain('Couldn&#x27;t check which provider spoken replies use.')
    expect(html).not.toContain('Add a Gemini API key')
    expect(html).toMatch(/<button[^>]*>Retry<\/button>/)
  })

  it('a_saved_Local_choice_shows_the_download_text_and_never_the_key_failure', () => {
    mocks.keyStatusError = { code: 'keystore_unavailable', message: 'x' }
    const html = renderReadiness(null, { voiceRepliesProvider: 'local' }, 'missing')
    expect(html).toContain('Download the reply voice model below to turn this on.')
    expect(html).not.toContain('Couldn&#x27;t check the Gemini API key.')
    expect(html).not.toMatch(/<button[^>]*>Retry<\/button>/)
  })

  it('a_ready_Gemini_route_has_no_blocker_even_while_the_local_model_downloads', () => {
    expect(spokenRepliesBlocker({ available: true, model: 'downloading', readiness: 'ready' })).toBeNull()
    expect(spokenRepliesBlocker({ available: true, model: 'missing', readiness: 'gemini_missing_key' })).toContain('Add a Gemini API key')
  })
})

describe('Spoken replies provider pointer (#2931)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.keyStatusError = null
  })

  function renderProvider(keySet: boolean | null, settings: Record<string, unknown>): string {
    mocks.effects.length = 0
    mocks.keySet = keySet
    mocks.voice = { available: true, status: { tts: { model: 'ready', clip: null } } }
    mocks.settings = { settings, setVoiceRepliesEnabled: vi.fn() }
    mocks.buttons.length = 0
    return renderToStaticMarkup(createElement(SpokenRepliesGroup))
  }

  it.each([
    ['there is no key and nothing is saved', false, {}, 'Local'],
    ['a key exists and nothing is saved', true, {}, 'Gemini'],
    ['Local is saved although a key exists', true, { voiceRepliesProvider: 'local' }, 'Local'],
    ['Gemini is saved although the key is gone', false, { voiceRepliesProvider: 'gemini' }, 'Gemini']
  ] as const)('names_the_provider_in_use_when_%s', (_name, keySet, settings, expected) => {
    const html = renderProvider(keySet, settings)
    expect(html).toContain(`Spoken replies use ${expected}.`)
    expect(html).not.toContain(`Spoken replies use ${expected === 'Gemini' ? 'Local' : 'Gemini'}.`)
  })

  it('names_no_provider_until_the_key_status_is_known', () => {
    const html = renderProvider(null, {})
    expect(html).not.toContain('Spoken replies use')
    expect(html).toContain('Checking which provider spoken replies use')
  })

  it('stops_saying_checking_once_the_key_status_read_has_failed', () => {
    mocks.keyStatusError = { code: 'keystore_unavailable', message: 'x' }
    const html = renderProvider(null, {})
    expect(html).toContain('Couldn&#x27;t check which provider spoken replies use.')
    expect(html).not.toContain('Checking which provider')
  })

  it('reads_the_key_status_on_mount_only_while_it_is_unknown', () => {
    renderProvider(null, {})
    for (const effect of mocks.effects) effect()
    expect(mocks.refreshKeyStatus).toHaveBeenCalledOnce()
    vi.clearAllMocks()
    for (const keySet of [true, false]) {
      renderProvider(keySet, {})
      for (const effect of mocks.effects) effect()
    }
    expect(mocks.refreshKeyStatus).not.toHaveBeenCalled()
  })

  it('the_link_button_opens_the_Voice_settings_page', () => {
    const html = renderProvider(true, {})
    const button = mocks.buttons.find((props) => props.variant === 'link')
    expect(html).toContain('Change in Settings &gt; Voice')
    button?.onClick?.({} as never)
    expect(mocks.openSettings).toHaveBeenCalledExactlyOnceWith('voice')
  })
})
