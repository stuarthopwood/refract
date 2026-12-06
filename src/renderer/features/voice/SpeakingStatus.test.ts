// The repo has no DOM, so the view renders to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ComposerVoiceView, type ComposerVoiceViewProps } from './ComposerVoice'
import { SpeakingStatus, type SpeakingStatusProps } from './SpeakingStatus'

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
