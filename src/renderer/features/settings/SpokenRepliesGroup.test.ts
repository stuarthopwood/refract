// No jsdom: the group is rendered to a string with its two child panels stubbed; the switch is read through the props the real row receives.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SettingSwitchRow as SettingSwitchRowComponent } from '@/components/SettingSwitchRow'
import { SpokenRepliesGroup, spokenRepliesBlocker } from './SpokenRepliesGroup'

const mocks = vi.hoisted(() => ({
  voice: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  rows: [] as Record<string, unknown>[]
}))

vi.mock('@/state/voice-store', () => ({ useVoiceStore: (select: (state: object) => unknown) => select(mocks.voice) }))
vi.mock('@/state', () => ({ useSettingsStore: (select: (state: object) => unknown) => select(mocks.settings) }))
vi.mock('./VoiceModelPanel', () => ({ VoiceModelPanel: () => null }))
vi.mock('./ReplyClipPicker', () => ({ ReplyClipPicker: () => null }))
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
  beforeEach(() => vi.clearAllMocks())

  it('renders_off_by_default', () => {
    render('ready', true)
    expect(mocks.rows[0]).toMatchObject({ checked: false, disabled: false })
  })

  it('stays_disabled_with_the_model_missing_and_names_the_model', () => {
    const html = render('missing', true)
    expect(mocks.rows[0]).toMatchObject({ disabled: true, checked: false })
    expect(html).toContain('Download the reply voice model below to turn this on.')
  })

  it('stays_disabled_with_the_clip_missing_and_names_the_clip', () => {
    const html = render('ready', false)
    expect(mocks.rows[0]).toMatchObject({ disabled: true })
    expect(html).toContain('Choose a reference clip below to turn this on.')
  })

  it('names_both_blockers_when_both_are_missing', () => {
    const html = render('missing', false)
    expect(mocks.rows[0]).toMatchObject({ disabled: true })
    expect(html).toContain('Download the reply voice model and choose a reference clip below')
  })

  it('shows_a_saved_on_setting_as_off_while_a_blocker_remains', () => {
    render('ready', false, true)
    expect(mocks.rows[0]).toMatchObject({ checked: false, disabled: true })
    render('ready', true, true)
    expect(mocks.rows[0]).toMatchObject({ checked: true, disabled: false })
  })

  it('waits_for_a_download_in_progress_and_for_a_status_that_has_not_arrived', () => {
    expect(spokenRepliesBlocker({ available: true, model: 'downloading', hasClip: true })).toContain('still downloading')
    expect(spokenRepliesBlocker({ available: true, model: null, hasClip: true })).not.toBeNull()
    expect(spokenRepliesBlocker({ available: false, model: 'ready', hasClip: true })).toContain('not available')
  })
})
