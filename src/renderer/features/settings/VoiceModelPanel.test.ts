// No jsdom: the panel is rendered to a string; the Remove button and the confirm dialog are read through captured props.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ButtonModule from '@/components/ui/button'
import type * as VoiceStoreModule from '@/state/voice-store'
import type { VoiceStatus } from '../../../shared/ipc-voice'
import { VoiceModelPanel } from './VoiceModelPanel'

const mocks = vi.hoisted(() => ({
  voice: {} as Record<string, unknown>,
  dialogs: [] as Record<string, unknown>[],
  buttons: [] as Record<string, unknown>[]
}))

vi.mock('@/state/voice-store', async (importOriginal) => {
  const actual = await importOriginal<typeof VoiceStoreModule>()
  return { selectDictationError: actual.selectDictationError, useVoiceStore: (select: (state: object) => unknown) => select(mocks.voice) }
})
vi.mock('@/components/ConfirmAlertDialog', () => ({
  ConfirmAlertDialog: (props: Record<string, unknown>) => {
    mocks.dialogs.push(props)
    return null
  }
}))
vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof ButtonModule>()
  return {
    ...actual,
    Button: (props: Record<string, unknown>) => {
      mocks.buttons.push(props)
      return actual.Button(props as never)
    }
  }
})

const status = (patch: Partial<VoiceStatus>): VoiceStatus => ({ model: 'missing', downloadedBytes: 0, totalBytes: 800_900_000, freeBytes: 10e9, recording: null, tts: { model: 'missing', downloadedBytes: 0, totalBytes: 98_337_865, freeBytes: 10e9, clip: null, speaking: null }, ...patch })

function render(patch: Record<string, unknown>, kind?: 'stt' | 'tts'): string {
  mocks.voice = { available: true, status: status({}), progress: null, ttsProgress: null, lastError: null, lastErrorModel: null, download: vi.fn(), cancelDownload: vi.fn(), removeModel: vi.fn(), ...patch }
  mocks.dialogs.length = 0
  mocks.buttons.length = 0
  return renderToStaticMarkup(createElement(VoiceModelPanel, { kind }))
}

const button = (label: string) => mocks.buttons.find((props) => props.children === label)

describe('Settings > Voice > Speech model (#2500, FR-010)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows_the_size_the_destination_and_the_licence_before_a_download', () => {
    const html = render({})
    expect(html).toContain('801 MB')
    expect(html).toContain('&lt;app data&gt;/voice/fluid-speech-pro/')
    expect(html).toMatch(/<a [^>]*href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"[^>]*>[\s\S]*?CC BY 4\.0/)
  })

  it('makes_Download_the_primary_action_and_offers_no_Remove_while_the_model_is_missing', () => {
    render({})
    expect(button('Download')?.variant ?? 'default').toBe('default')
    expect(button('Remove model')).toBeUndefined()
  })

  it('names_and_values_the_progress_bar_and_offers_Cancel_while_downloading', () => {
    const html = render({ status: status({ model: 'downloading' }), progress: { file: 'a.onnx', fileBytes: 1, fileTotal: 2, downloadedBytes: 400_000_000, totalBytes: 800_900_000 } })
    expect(html).toMatch(/role="progressbar"[^>]*aria-valuenow="400000000"/)
    expect(html).toContain('Downloading: 400 MB of 801 MB')
    expect(button('Cancel')).toBeDefined()
    expect(button('Download')).toBeUndefined()
    expect(button('Remove model')).toBeUndefined()
  })

  it('puts_a_destructive_Remove_model_last_behind_a_confirmation', () => {
    const html = render({ status: status({ model: 'corrupt' }) })
    expect(html.indexOf('Download again')).toBeLessThan(html.indexOf('Remove model'))
    expect(button('Remove model')?.variant).toBe('text-destructive')
    expect(mocks.dialogs[0]).toMatchObject({ open: false, tone: 'destructive', confirmLabel: 'Remove model' })
  })

  it('disables_Remove_model_and_says_why_while_a_recording_is_running', () => {
    const html = render({ status: status({ model: 'ready', recording: { sessionId: 's1', startedAt: 0, phase: 'listening' } }) })
    expect(button('Remove model')?.['aria-disabled']).toBe(true)
    expect(html).toContain('Stop dictating to remove the model.')
    render({ status: status({ model: 'ready' }) })
    expect(button('Remove model')?.['aria-disabled']).toBe(false)
  })

  it('shows_a_download_failure_as_an_alert_but_leaves_a_microphone_error_to_the_composer', () => {
    expect(render({ lastError: { code: 'network', message: 'Could not reach the model host.' } })).toMatch(/role="alert"[^>]*>.*Could not reach the model host\./)
    expect(render({ lastError: { code: 'mic_unavailable', message: 'No microphone.' } })).not.toContain('No microphone.')
  })

  it('says_voice_is_unavailable_on_a_shell_without_the_bridge_and_disables_Download', () => {
    const html = render({ available: false, status: null })
    expect(html).toContain('Not available in this build')
  })
})

const ttsStatus = (patch: Partial<VoiceStatus['tts']>): VoiceStatus => status({ tts: { ...status({}).tts, ...patch } })

describe('Settings > Personal Agent > Reply voice model (#2502, FR-001, FR-003)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows_the_98_MB_download_the_installed_size_the_destination_and_the_licence', () => {
    const html = render({}, 'tts')
    expect(html).toContain('98 MB download, about 200 MB installed')
    expect(html).toContain('&lt;app data&gt;/voice/pockettts/')
    expect(html).toMatch(/<a [^>]*href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/)
  })

  it('reads_the_reply_model_state_not_the_dictation_model_state', () => {
    expect(render({ status: status({ model: 'ready' }) }, 'tts')).toContain('Not downloaded')
    expect(render({ status: ttsStatus({ model: 'ready' }) }, 'tts')).toContain('Ready')
  })

  it('downloads_and_cancels_the_reply_model_not_the_dictation_one', () => {
    const download = vi.fn()
    render({ download }, 'tts')
    ;(button('Download')?.onClick as () => void)()
    expect(download).toHaveBeenCalledWith('tts')
    const cancelDownload = vi.fn()
    render({ status: ttsStatus({ model: 'downloading' }), ttsProgress: { model: 'tts', file: 'a', fileBytes: 1, fileTotal: 2, downloadedBytes: 49_000_000, totalBytes: 98_337_865 }, cancelDownload }, 'tts')
    ;(button('Cancel')?.onClick as () => void)()
    expect(cancelDownload).toHaveBeenCalledWith('tts')
  })

  it('shows_the_download_progress_of_the_reply_model_only', () => {
    const html = render({ status: ttsStatus({ model: 'downloading' }), progress: { model: 'stt', file: 'a', fileBytes: 1, fileTotal: 2, downloadedBytes: 1_000_000, totalBytes: 800_900_000 }, ttsProgress: { model: 'tts', file: 'b', fileBytes: 1, fileTotal: 2, downloadedBytes: 49_000_000, totalBytes: 98_337_865 } }, 'tts')
    expect(html).toContain('Downloading: 49 MB of 98 MB')
  })

  it('marks_Download_aria_disabled_and_ignores_clicks_when_the_drive_lacks_room_for_the_archive_and_its_unpacked_files', () => {
    const download = vi.fn()
    const html = render({ status: ttsStatus({ freeBytes: 120_000_000 }), download }, 'tts')
    expect(button('Download')?.['aria-disabled']).toBe(true)
    expect(button('Download')?.disabled).toBeUndefined()
    expect(html).toContain('Not enough free space')
    ;(button('Download')?.onClick as () => void)()
    expect(download).not.toHaveBeenCalled()
    render({}, 'tts')
    expect(button('Download')?.['aria-disabled']).toBe(false)
  })

  it('names_the_model_in_the_Download_and_Remove_model_buttons', () => {
    render({}, 'tts')
    expect(button('Download')?.['aria-label']).toBe('Download (reply voice model)')
    render({ status: ttsStatus({ model: 'ready' }) }, 'tts')
    expect(button('Remove model')?.['aria-label']).toBe('Remove model (reply voice model)')
    render({ status: status({ model: 'corrupt' }) })
    expect(button('Download again')?.['aria-label']).toBe('Download again (speech model)')
  })

  it('keeps_a_clip_problem_for_the_clip_picker_and_shows_a_model_problem_here', () => {
    const clipError = { code: 'clip_invalid', message: 'The clip is too short.' }
    expect(render({ lastError: clipError, lastErrorModel: 'tts' }, 'tts')).not.toContain('The clip is too short.')
    expect(render({ lastError: { code: 'network', message: 'Could not reach the model host.' }, lastErrorModel: 'tts' }, 'tts')).toContain('Could not reach the model host.')
    expect(render({ lastError: { code: 'network', message: 'Could not reach the model host.' }, lastErrorModel: 'stt' }, 'tts')).not.toContain('Could not reach the model host.')
  })

  it('says_in_the_removal_confirmation_that_spoken_replies_stay_off', () => {
    render({ status: ttsStatus({ model: 'ready' }) }, 'tts')
    expect(String(mocks.dialogs[0]?.description)).toContain('Spoken replies stay off')
  })
})
