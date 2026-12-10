import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CHARACTER_ART_CREDIT, DEFAULT_VOICE_CREDIT, REPLY_VOICE_CONVERSION_NOTE, REPLY_VOICE_CREDIT, ReplyVoiceCredit } from './ReplyVoiceCredit'
import { markupText } from './markupText'

const visibleText = markupText

describe('Reply voice credit (#2502, FR-017)', () => {
  it('states_the_exact_credit_sentence_as_text_with_the_licence_link_and_the_ONNX_note', () => {
    expect(REPLY_VOICE_CREDIT).toBe('PocketTTS by Kyutai, CC BY 4.0')
    const html = renderToStaticMarkup(createElement(ReplyVoiceCredit))
    const text = visibleText(html)
    // The link adds its own screen-reader suffix after the visible text, so the credit and the note are read as two runs.
    expect(text).toContain(REPLY_VOICE_CREDIT)
    expect(text.indexOf(REPLY_VOICE_CONVERSION_NOTE)).toBeGreaterThan(text.indexOf(REPLY_VOICE_CREDIT))
    expect(html).toMatch(/<a [^>]*href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/)
    expect(REPLY_VOICE_CONVERSION_NOTE).toBe('The weights were converted to ONNX by sherpa-onnx.')
  })

  it('credits_the_default_voice_and_its_licence_after_the_model_credit', () => {
    expect(DEFAULT_VOICE_CREDIT).toBe('Default voice: Alba MacKenna (casual) from Kyutai TTS voices, CC BY 4.0')
    const html = renderToStaticMarkup(createElement(ReplyVoiceCredit))
    const text = visibleText(html)
    expect(text.indexOf('Default voice: Alba MacKenna')).toBeGreaterThan(text.indexOf(REPLY_VOICE_CONVERSION_NOTE))
    expect(html.match(/href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/g)).toHaveLength(2)
  })

  it('credits_the_character_art_to_its_author_under_About', () => {
    const text = visibleText(renderToStaticMarkup(createElement(ReplyVoiceCredit)))
    expect(CHARACTER_ART_CREDIT).toBe('Character art by Stuart Hopwood')
    expect(text).toContain(CHARACTER_ART_CREDIT)
    expect(text.indexOf('About')).toBeLessThan(text.indexOf(CHARACTER_ART_CREDIT))
  })
})
