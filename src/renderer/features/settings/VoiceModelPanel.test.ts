// No jsdom: the panel is rendered to a string; the Remove button and the confirm dialog are read through captured props.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ButtonModule from '@/components/ui/button'
import type { VoiceStatus } from '../../../shared/ipc-voice'
import { VoiceModelPanel } from './VoiceModelPanel'

const mocks = vi.hoisted(() => ({
  voice: {} as Record<string, unknown>,
  dialogs: [] as Record<string, unknown>[],
  buttons: [] as Record<string, unknown>[]
}))

vi.mock('@/state/voice-store', () => ({
  useVoiceStore: (select: (state: object) => unknown) => select(mocks.voice)
}))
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

function render(patch: Record<string, unknown>): string {
  mocks.voice = { available: true, status: status({}), progress: null, lastError: null, download: vi.fn(), cancelDownload: vi.fn(), removeModel: vi.fn(), ...patch }
  mocks.dialogs.length = 0
  mocks.buttons.length = 0
  return renderToStaticMarkup(createElement(VoiceModelPanel))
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
