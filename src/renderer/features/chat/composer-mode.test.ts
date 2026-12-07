import { describe, expect, it } from 'vitest'
import { composerModeFor, SIDE_QUESTION_REFUSAL, sideQuestionRefusal } from './composer-mode'

describe('composerModeFor', () => {
  it.each([
    ['a Manager', { manager: true }, 'side-question'],
    ['a Session with manager false', { manager: false }, 'message'],
    ['an old row with no manager field', {}, 'message'],
    ['no Session yet', undefined, 'message'],
    ['a Session that was closed', null, 'message']
  ] as const)('%s', (_name, session, expected) => {
    expect(composerModeFor(session)).toBe(expected)
  })
})

describe('sideQuestionRefusal', () => {
  it.each([
    ['a plain question', 'why did it pick that?', false, undefined],
    ['a slash command', '/new start over', false, SIDE_QUESTION_REFUSAL],
    ['a slash command after leading space', '  /compact', false, SIDE_QUESTION_REFUSAL],
    ['a plain question with an attachment', 'what is in this?', true, SIDE_QUESTION_REFUSAL],
    ['a path in the middle of a sentence', 'is src/a/b.ts used?', false, undefined]
  ] as const)('%s', (_name, text, hasAttachments, expected) => {
    expect(sideQuestionRefusal(text, hasAttachments)).toBe(expected)
  })
})
