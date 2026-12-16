import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../../shared/model'
import type { VoiceTurn } from '../../shared/ipc-voice'
import { mergeTimed, mergeVoiceTurns, voiceTurnItem } from './voiceTurns'

const turn = (id: string, role: VoiceTurn['role'], at: number, text = id): VoiceTurn => ({ id, liveSessionId: 'live-1', role, text, at })
const user = (id: string, at: number): TranscriptItem => ({ kind: 'user', id, text: id, at })
const reply = (id: string): TranscriptItem => ({ kind: 'assistant-text', id, text: id, streaming: false })
const ids = (items: { id: string }[]): string[] => items.map((item) => item.id)

describe('voiceTurnItem', () => {
  it('Given a user and a model turn, Then they become info notices whose ids name the speaker', () => {
    expect(voiceTurnItem(turn('t1', 'user', 5, 'hello'))).toEqual({ kind: 'notice', id: 'voice-user:t1', level: 'info', text: 'hello' })
    expect(voiceTurnItem(turn('t2', 'model', 6, 'hi'))).toEqual({ kind: 'notice', id: 'voice-agent:t2', level: 'info', text: 'hi' })
  })

  it('Given the same stored turn twice, Then the row object is reused so a memoised row never re-renders', () => {
    const stored = turn('t1', 'user', 5)
    expect(voiceTurnItem(stored)).toBe(voiceTurnItem(stored))
  })
})

describe('mergeVoiceTurns', () => {
  it('Given turns before, between and after typed messages, Then they land in time order', () => {
    const items = [user('u1', 100), reply('a1'), user('u2', 300), reply('a2')]
    const merged = mergeVoiceTurns(items, [turn('t3', 'user', 400), turn('t1', 'user', 50), turn('t2', 'model', 200)])
    expect(ids(merged)).toEqual(['voice-user:t1', 'u1', 'a1', 'voice-agent:t2', 'u2', 'a2', 'voice-user:t3'])
  })

  it('Given turns that share a time, Then arrival order is kept and an existing item comes first', () => {
    const merged = mergeVoiceTurns([user('u1', 100)], [turn('t1', 'user', 100), turn('t2', 'model', 100)])
    expect(ids(merged)).toEqual(['u1', 'voice-user:t1', 'voice-agent:t2'])
  })

  it('Given the same turn twice, Then it shows once', () => {
    const merged = mergeVoiceTurns([], [turn('t1', 'user', 1), turn('t1', 'user', 1)])
    expect(ids(merged)).toEqual(['voice-user:t1'])
  })

  it('Given a restart, Then the reloaded turns give the same merge as the live ones did', () => {
    const items = [user('u1', 100), reply('a1')]
    const live = [turn('t1', 'user', 150), turn('t2', 'model', 160)]
    const afterRestart = JSON.parse(JSON.stringify(live)) as VoiceTurn[]
    expect(mergeVoiceTurns(items, afterRestart)).toEqual(mergeVoiceTurns(items, live))
  })

  it('Given OMP items, Then none is altered or dropped and the input array is untouched', () => {
    const items = [user('u1', 100), reply('a1'), user('u2', 300)]
    const snapshot = JSON.parse(JSON.stringify(items)) as TranscriptItem[]
    const merged = mergeVoiceTurns(items, [turn('t1', 'user', 200)])
    expect(items).toEqual(snapshot)
    expect(merged.filter((item) => !item.id.startsWith('voice-'))).toEqual(snapshot)
  })

  it('Given no turns, Then the same array comes back', () => {
    const items = [user('u1', 1)]
    expect(mergeVoiceTurns(items, [])).toBe(items)
  })
})

describe('mergeTimed', () => {
  it('Given a notice timed between two messages, Then it lands there beside the spoken turns', () => {
    const dropped: TranscriptItem = { kind: 'notice', id: 'live-dropped:s1:250', level: 'warning', text: 'Some Live audio was dropped.' }
    const merged = mergeTimed([user('u1', 100), user('u2', 300)], [{ at: 250, item: dropped }])
    expect(ids(merged)).toEqual(['u1', 'live-dropped:s1:250', 'u2'])
  })
})
