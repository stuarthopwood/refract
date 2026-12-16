import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CONTEXT_PRESENTATION, isVoiceTurnKind } from './contextLinePresentation'

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} })
}))

import { NoticeRow } from './NoticeRow'

const render = (context: 'voice-user' | 'voice-agent') => renderToStaticMarkup(createElement(NoticeRow, { level: 'info', text: 'hello', context }))

describe('voice turn presentation', () => {
  it('Given a user turn, Then it shows the microphone with an sr-only "You said (voice)" prefix and no tint', () => {
    const html = render('voice-user')
    expect(html).toContain('lucide-mic')
    expect(html).toMatch(/sr-only[^>]*>You said \(voice\):/)
    expect(html).not.toContain('text-notice-info-fg')
    expect(html).not.toContain('Info:')
  })

  it('Given an agent turn, Then it shows the audio icon with a "Gemini (voice)" prefix and no tint', () => {
    const html = render('voice-agent')
    expect(html).toContain('lucide-audio-lines')
    expect(html).toMatch(/sr-only[^>]*>Gemini \(voice\):/)
    expect(html).not.toContain('text-notice-info-fg')
  })

  it.each(['voice-user', 'voice-agent'] as const)('Given a 300-character %s turn, Then it shows in full with no expand control and the chat text colour', (context) => {
    const text = `${'word '.repeat(59)}ends.`
    expect(text).toHaveLength(300)
    const html = renderToStaticMarkup(createElement(NoticeRow, { level: 'info', text, context }))
    expect(html).toContain(text)
    expect(html).not.toContain('<button')
    expect(html).toContain('text-chat-foreground')
    expect(html).not.toMatch(/(^|[\s"])text-foreground[\s"]/)
  })

  it('Given a long multi-line voice turn, Then it still shows in full with no expand control', () => {
    const html = renderToStaticMarkup(createElement(NoticeRow, { level: 'info', text: 'first line\nsecond line', context: 'voice-user' }))
    expect(html).not.toContain('<button')
    expect(html).toContain('second line')
  })

  it('Given a kind, Then only the voice kinds are voice turns', () => {
    expect(isVoiceTurnKind('voice-user')).toBe(true)
    expect(isVoiceTurnKind('away')).toBe(false)
    expect(CONTEXT_PRESENTATION.away.label).toBe('Away Mode:')
  })
})
