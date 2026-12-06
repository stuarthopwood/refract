import { beforeEach, describe, expect, it } from 'vitest'
import { useBinaryAnswerStore } from './binary-answer-store'

const store = () => useBinaryAnswerStore.getState()

beforeEach(() => useBinaryAnswerStore.setState({ bySession: {} }))

describe('useBinaryAnswerStore', () => {
  it('keeps the first answer per Session and item and refuses a second', () => {
    expect(store().answer('s1', 'n1', 'yes')).toBe(true)
    expect(store().answer('s1', 'n1', 'no')).toBe(false)
    expect(store().bySession.s1?.n1).toBe('yes')
  })

  it('keeps answers apart by item and by Session', () => {
    store().answer('s1', 'n1', 'yes')
    expect(store().answer('s1', 'n2', 'no')).toBe(true)
    expect(store().answer('s2', 'n1', 'no')).toBe(true)
    expect(store().bySession).toEqual({ s1: { n1: 'yes', n2: 'no' }, s2: { n1: 'no' } })
  })

  it('drops a closed Session and keeps the state object when nothing goes', () => {
    store().answer('s1', 'n1', 'yes')
    store().answer('s2', 'n1', 'no')
    const before = store().bySession
    store().pruneSessions(new Set(['s1', 's2']))
    expect(store().bySession).toBe(before)
    store().pruneSessions(new Set(['s2']))
    expect(Object.keys(store().bySession)).toEqual(['s2'])
  })
})
