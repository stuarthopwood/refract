import { describe, expect, it } from 'vitest'
import { PTT_IDLE, pttReduce, type PttEvent, type PttState } from './pushToTalkMachine'

const LISTENING_UNCONFIRMED: PttState = { kind: 'listening', confirmed: false }
const LISTENING: PttState = { kind: 'listening', confirmed: true }
const down: PttEvent = { type: 'chordDown' }

describe('pttReduce', () => {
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

  it('a mic-button start in flight is tracked without a command, so blur and escape cancel it', () => {
    const started = pttReduce(PTT_IDLE, { type: 'micStart' })
    expect(started).toEqual({ state: LISTENING_UNCONFIRMED, command: null })
    for (const type of ['blur', 'escape'] as const) expect(pttReduce(started.state, { type })).toEqual({ state: PTT_IDLE, command: 'cancel' })
    expect(pttReduce({ kind: 'error' }, { type: 'micStart' }).state).toEqual(LISTENING_UNCONFIRMED)
    expect(pttReduce(LISTENING, { type: 'micStart' })).toEqual({ state: LISTENING, command: null })
    expect(pttReduce({ kind: 'transcribing' }, { type: 'micStart' }).state).toEqual({ kind: 'transcribing' })
  })

  describe('click-to-toggle chordPress', () => {
    const press: PttEvent = { type: 'chordPress' }

    it('starts from idle and from an error', () => {
      expect(pttReduce(PTT_IDLE, press)).toEqual({ state: LISTENING_UNCONFIRMED, command: 'start' })
      expect(pttReduce({ kind: 'error' }, press).command).toBe('start')
    })

    it('stops a confirmed recording and waits for the transcript', () => {
      expect(pttReduce(LISTENING, press)).toEqual({ state: { kind: 'transcribing' }, command: 'stop' })
    })

    it('a press while the start is pending stops once, never starting a second recording', () => {
      const first = pttReduce(PTT_IDLE, press)
      const second = pttReduce(first.state, press)
      expect(second).toEqual({ state: { kind: 'transcribing' }, command: 'stop' })
      expect(pttReduce(second.state, press).command).toBeNull()
    })

    it('is ignored while transcribing', () => {
      expect(pttReduce({ kind: 'transcribing' }, press)).toEqual({ state: { kind: 'transcribing' }, command: null })
    })

    it('escape and blur still cancel a click-started recording', () => {
      const started = pttReduce(PTT_IDLE, press).state
      for (const type of ['escape', 'blur'] as const) expect(pttReduce(started, { type })).toEqual({ state: PTT_IDLE, command: 'cancel' })
    })
  })
})
