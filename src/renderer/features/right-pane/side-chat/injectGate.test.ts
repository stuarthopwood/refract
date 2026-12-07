import { describe, expect, it } from 'vitest'
import type { SideChatRecord } from '../../../../shared/frames'
import { EMPTY_REASON, INJECTING_REASON, SLASH_REASON, injectBlockedReason, injectableBlock, isInjectShortcut, shortcutTarget } from './injectGate'

const record = (id: string, answer: string, status: SideChatRecord['status'] = 'complete'): SideChatRecord =>
  ({ id, topicId: id, question: 'q', status, answer }) as SideChatRecord

describe('injectableBlock', () => {
  it('returns the closed block of a finished answer', () => {
    expect(injectableBlock(record('r1', 'x <inject> do it </inject>'))).toBe('do it')
  })

  it('keeps an empty closed block so the panel can say why it cannot go', () => {
    expect(injectableBlock(record('r1', '<inject>  </inject>'))).toBe('')
  })

  it('has no block while streaming, unclosed, absent or unfinished', () => {
    expect(injectableBlock(record('r1', '<inject>do', 'complete'))).toBeUndefined()
    expect(injectableBlock(record('r1', 'plain'))).toBeUndefined()
    expect(injectableBlock(record('r1', '<inject>do</inject>', 'running'))).toBeUndefined()
    expect(injectableBlock({ status: 'complete', answer: undefined })).toBeUndefined()
  })
})

describe('injectBlockedReason', () => {
  it('names why a block cannot be sent, busy first', () => {
    expect(injectBlockedReason('/compact', true)).toBe(INJECTING_REASON)
    expect(injectBlockedReason('', false)).toBe(EMPTY_REASON)
    expect(injectBlockedReason('  /compact', false)).toBe(SLASH_REASON)
  })

  it('is undefined for a sendable block', () => {
    expect(injectBlockedReason('run the tests', false)).toBeUndefined()
  })
})

describe('shortcutTarget', () => {
  const records = [record('r1', '<inject>a</inject>'), record('r2', '<inject>/b</inject>'), record('r3', 'no block')]

  it('picks the newest unsent block, blocked ones included', () => {
    expect(shortcutTarget(records, [])?.id).toBe('r2')
  })

  it('skips blocks already sent', () => {
    expect(shortcutTarget(records, ['r2'])?.id).toBe('r1')
    expect(shortcutTarget(records, ['r1', 'r2'])).toBeUndefined()
  })
})

describe('isInjectShortcut', () => {
  const keys = { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, code: 'KeyI', isComposing: false }

  it('accepts plain Alt+I', () => {
    expect(isInjectShortcut(keys)).toBe(true)
  })

  it.each([
    ['during composition', { isComposing: true }],
    ['without Alt', { altKey: false }],
    ['with Ctrl', { ctrlKey: true }],
    ['with Meta', { metaKey: true }],
    ['with Shift', { shiftKey: true }],
    ['on another key', { code: 'KeyJ' }]
  ])('ignores the chord %s', (_label, over) => {
    expect(isInjectShortcut({ ...keys, ...over })).toBe(false)
  })
})
