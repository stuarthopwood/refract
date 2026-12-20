// The repo has no DOM, so the view renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ComposerVoiceView, type ComposerVoiceViewProps } from './ComposerVoice'
import { composerOf, liveEngineText, LiveEngineStatus, SpeakingStatus, type SpeakingStatusProps } from './SpeakingStatus'

// A closed Radix tooltip renders no content, so the label is asserted through aria-label.
vi.mock('@/components/ui/tooltip', () => {
  const passthrough = ({ children }: { children?: unknown }) => children
  return { TooltipProvider: passthrough, Tooltip: passthrough, TooltipTrigger: passthrough, TooltipContent: () => null }
})

const noop = () => undefined
const speech: SpeakingStatusProps = { speaking: true, motionReduced: false, errorCode: null, onStop: noop, onErrorAction: noop }
const render = (props: Partial<SpeakingStatusProps> = {}): string => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SpeakingStatus, { ...speech, ...props })))

const dictationOff: ComposerVoiceViewProps = {
  enabled: false,
  chord: ['Ctrl', 'Space'],
  phase: null,
  recordingStyle: 'click',
  elapsedMs: 0,
  motionReduced: false,
  errorCode: null,
  downloadPercent: null,
  onStart: noop,
  onStop: noop,
  onCancel: noop,
  onErrorAction: noop
}

describe('SpeakingStatus', () => {
  test('Given nothing is speaking and no error, Then nothing renders', () => {
    expect(render({ speaking: false })).toBe('')
  })

  test('Given speech is playing, Then the Speaking text and a labelled Stop speaking button show', () => {
    const html = render()
    expect(html).toContain('Speaking')
    expect(html).toContain('aria-label="Stop speaking"')
    expect(html).toContain('animate-pulse')
  })

  test('Given reduced motion, Then the icon does not pulse', () => {
    expect(render({ motionReduced: true })).not.toContain('animate-pulse')
  })

  test('Given a missing clip, Then the message and its Choose clip action show without a Stop button', () => {
    const html = render({ speaking: false, errorCode: 'clip_missing' })
    expect(html).toContain('No voice clip is chosen.')
    expect(html).toContain('Choose clip')
    expect(html).not.toContain('Stop speaking')
  })

  test('Given speech paused while recording, Then the message shows with no action button', () => {
    const html = render({ speaking: false, errorCode: 'recording-active' })
    expect(html).toContain('Speech paused while recording')
    expect(html).not.toContain('<button')
  })

  test('Given a Gemini reply error without a retry, Then no Use local this time button shows', () => {
    expect(render({ speaking: false, errorCode: 'gemini_rate_limited', canUseLocal: false })).not.toContain('<button')
  })

  test('Given a Gemini reply error, Then the one action is Use local this time named for Spoken replies and the reply stays on screen', () => {
    const html = render({ speaking: false, errorCode: 'gemini_rate_limited', canUseLocal: true })
    expect(html).toContain('Gemini is rate limited or out of quota. The reply is still on screen.')
    expect(html).toContain('aria-label="Use local this time for Spoken replies"')
    expect(html).not.toContain('Retry')
  })

  test('Given a reply error with a detail line, Then it shows under the message; without one the message stands alone', () => {
    const line = 'Model gemini-3.1-flash-tts-preview, status 400. Google said: Voice not allowed.'
    const html = render({ speaking: false, errorCode: 'gemini_error', canUseLocal: true, errorDetail: line })
    expect(html.indexOf('Gemini returned an error.')).toBeLessThan(html.indexOf(line))
    expect(render({ speaking: false, errorCode: 'gemini_error', canUseLocal: true }).match(/data-slot="alert-description"/g)).toHaveLength(1)
  })

  test('Given a non-Gemini reply error, Then it keeps its old action and no Use local button', () => {
    expect(render({ speaking: false, errorCode: 'audio_output_unavailable' })).not.toContain('Use local')
    expect(render({ speaking: false, errorCode: 'tts_model_missing' })).toContain('Download speech model')
  })
})

describe('composerOf', () => {
  interface FakeNode {
    attributes: string[]
  }
  const node = (attributes: string[]): FakeNode => ({ attributes })
  // Just enough of a selector engine for `[name]`: a node matches when it carries that attribute.
  const pane = (nodes: FakeNode[]) => ({
    querySelector: (selector: string) => nodes.find((candidate) => candidate.attributes.includes(selector.slice(1, -1))) ?? null
  })

  test('Given a pane with a labelled lookalike, Then the element carrying the composer hook is the one found', () => {
    const lookalike = node(['aria-label'])
    const composer = node(['aria-label', 'data-composer-input'])
    const inside = { closest: () => pane([lookalike, composer]) }
    expect(composerOf(inside as unknown as Element)).toBe(composer)
  })

  test('Given no composer in the pane or no pane, Then nothing is found', () => {
    expect(composerOf({ closest: () => pane([node(['aria-label'])]) } as unknown as Element)).toBeNull()
    expect(composerOf({ closest: () => null } as unknown as Element)).toBeNull()
    expect(composerOf(null)).toBeNull()
  })
})

describe('liveEngineText', () => {
  test('Given each engine, Then the line names it as unboxed " · " metadata', () => {
    expect(liveEngineText('gemini', false)).toBe('Microphone on · Gemini')
    expect(liveEngineText('local', false)).toBe('Microphone on · Local')
  })

  test('Given a one-off local start, Then it reads Local (this session); a Gemini run ignores the flag', () => {
    expect(liveEngineText('local', true)).toBe('Microphone on · Local (this session)')
    expect(liveEngineText('gemini', true)).toBe('Microphone on · Gemini')
  })

  test('Given the engine line, Then it renders with the mic icon and no alert box', () => {
    const html = renderToStaticMarkup(createElement(LiveEngineStatus, { text: liveEngineText('gemini', false) }))
    expect(html).toContain('data-voice-status="live"')
    expect(html).not.toContain('role=')
  })
})

describe('MicButton shortcut', () => {
  test('Given the configured chord, Then the mic button announces it as its keyboard shortcut', () => {
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerVoiceView, { ...dictationOff, enabled: true, chord: ['Ctrl', 'Shift', 'D'] })))
    expect(html).toContain('aria-keyshortcuts="Control+Shift+D"')
  })
})

describe('ComposerVoiceView speech slot', () => {
  const view = (props: Partial<ComposerVoiceViewProps>): string =>
    renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerVoiceView, { ...dictationOff, ...props })))

  test('Given dictation off and no speech slot, Then nothing renders', () => {
    expect(view({})).toBe('')
  })

  test('Given dictation off but a speech slot, Then Speaking shows and the mic button does not', () => {
    const html = view({ speech })
    expect(html).toContain('Speaking')
    expect(html).not.toContain('aria-pressed')
  })

  test('Given dictation on and no speech slot, Then the mic shows and Speaking does not', () => {
    const html = view({ enabled: true })
    expect(html).toContain('aria-pressed')
    expect(html).not.toContain('Speaking')
  })
})
