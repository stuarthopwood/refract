import { describe, expect, it } from 'vitest'
import { PTT_IDLE, pttReduce, type PttEvent, type PttState } from './pushToTalkMachine'

const LISTENING_UNCONFIRMED: PttState = { kind: 'listening', confirmed: false }
const LISTENING: PttState = { kind: 'listening', confirmed: true }
const down: PttEvent = { type: 'chordDown' }

describe('pttReduce (#2500)', () => {
  it('starts from idle and from an error, and from nowhere else', () => {
    expect(pttReduce(PTT_IDLE, down)).toEqual({ state: LISTENING_UNCONFIRMED, command: 'start' })
    expect(pttReduce({ kind: 'error' }, down).command).toBe('start')
    expect(pttReduce(LISTENING, down).command).toBeNull()
    expect(pttReduce({ kind: 'transcribing' }, down)).toEqual({ state: { kind: 'transcribing' }, command: null })
  })

  it('release while listening asks the backend to stop and waits for the transcript', () => {
    expect(pttReduce(LISTENING_UNCONFIRMED, { type: 'chordUp' })).toEqual({ state: { kind: 'transcribing' }, command: 'stop' })
    expect(pttReduce(PTT_IDLE, { type: 'chordUp' }).command).toBeNull()
  })

  it('blur and escape cancel only a recording', () => {
    for (const type of ['blur', 'escape'] as const) {
      expect(pttReduce(LISTENING, { type })).toEqual({ state: PTT_IDLE, command: 'cancel' })
      expect(pttReduce({ kind: 'transcribing' }, { type }).command).toBeNull()
      expect(pttReduce(PTT_IDLE, { type }).command).toBeNull()
    }
  })

  it('a stale idle status cannot cancel a start the backend has not confirmed', () => {
    expect(pttReduce(LISTENING_UNCONFIRMED, { type: 'statusChanged', phase: 'idle' }).state).toEqual(LISTENING_UNCONFIRMED)
    expect(pttReduce(LISTENING, { type: 'statusChanged', phase: 'idle' }).state).toEqual(PTT_IDLE)
  })

  it('follows the backend for auto-stop at the cap, completion and failure', () => {
    expect(pttReduce(LISTENING, { type: 'statusChanged', phase: 'transcribing' }).state).toEqual({ kind: 'transcribing' })
    expect(pttReduce({ kind: 'transcribing' }, { type: 'statusChanged', phase: 'idle' }).state).toEqual(PTT_IDLE)
    expect(pttReduce(LISTENING_UNCONFIRMED, { type: 'statusChanged', phase: 'error' }).state).toEqual({ kind: 'error' })
    expect(pttReduce({ kind: 'error' }, { type: 'statusChanged', phase: 'idle' }).state).toEqual({ kind: 'error' })
  })
})
