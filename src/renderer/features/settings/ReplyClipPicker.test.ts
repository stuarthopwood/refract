// No jsdom: the picker is rendered to a string and its buttons are driven through the props the real Button receives.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ButtonModule from '@/components/ui/button'
import { CLIP_CONSENT, ReplyClipPicker } from './ReplyClipPicker'

const mocks = vi.hoisted(() => ({
  voice: {} as Record<string, unknown>,
  buttons: [] as Record<string, unknown>[]
}))

vi.mock('@/state/voice-store', () => ({ useVoiceStore: (select: (state: object) => unknown) => select(mocks.voice) }))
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

const removeReplyClip = vi.fn()
const pickReplyClip = vi.fn()
const clip = { name: 'me.wav', bytes: 480_000 }

function render(voice: { model?: string; clip?: typeof clip | null; error?: { code: string; message: string } | null }): string {
  removeReplyClip.mockResolvedValue(true)
  mocks.voice = {
    available: true,
    status: { tts: { model: voice.model ?? 'ready', clip: voice.clip === undefined ? clip : voice.clip } },
    lastError: voice.error ?? null,
    lastErrorModel: voice.error ? 'tts' : null,
    pickReplyClip,
    removeReplyClip
  }
  mocks.buttons.length = 0
  return renderToStaticMarkup(createElement(ReplyClipPicker))
}

const button = (label: string) => mocks.buttons.find((props) => props.children === label)

describe('Settings > Personal Agent > Reference voice (#2502, FR-004)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('states_that_the_clip_stays_on_this_machine_and_needs_consent', () => {
    expect(render({}).replace(/&#x27;/g, "'")).toContain(CLIP_CONSENT)
  })

  it('shows_the_chosen_file_name_and_size_with_Remove_clip', () => {
    const html = render({})
    expect(html).toContain('me.wav, 480 KB')
    expect(button('Remove clip')).toBeDefined()
    render({ clip: null })
    expect(button('Remove clip')).toBeUndefined()
  })

  it('marks_Choose_clip_aria_disabled_and_ignores_clicks_until_the_reply_model_is_ready', () => {
    const html = render({ model: 'missing', clip: null })
    expect(button('Choose clip')?.['aria-disabled']).toBe(true)
    expect(button('Choose clip')?.disabled).toBeUndefined()
    expect(html).toContain('Download the reply voice model first.')
    ;(button('Choose clip')?.onClick as () => void)()
    expect(pickReplyClip).not.toHaveBeenCalled()
    render({ clip: null })
    expect(button('Choose clip')?.['aria-disabled']).toBe(false)
    ;(button('Choose clip')?.onClick as () => void)()
    expect(pickReplyClip).toHaveBeenCalledTimes(1)
  })

  it('shows_why_a_clip_was_refused_and_keeps_the_previous_file_name', () => {
    const html = render({ error: { code: 'clip_invalid', message: 'The clip is too short.' } })
    expect(html).toContain('The clip is too short.')
    expect(html).toContain('me.wav')
  })

  it('removes_the_clip_through_the_store_and_leaves_the_replies_setting_to_the_backend', () => {
    render({})
    ;(button('Remove clip')?.onClick as () => void)()
    expect(removeReplyClip).toHaveBeenCalledOnce()
  })
})
