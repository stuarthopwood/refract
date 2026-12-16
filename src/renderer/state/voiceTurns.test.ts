import { describe, expect, it } from 'vitest'
import type { TranscriptItem } from '../../shared/model'
import type { VoiceTurn } from '../../shared/ipc-voice'
import { mergeVoiceTurns, voiceTurnItem } from './voiceTurns'

const turn = (id: string, role: VoiceTurn['role'], at: number, text = id): VoiceTurn => ({ id, liveSessionId: 'live-1', role, text, at })
const user = (id: string, at: number): TranscriptItem => ({ kind: 'user', id, text: id, at })
const reply = (id: string): TranscriptItem => ({ kind: 'assistant-text', id, text: id, streaming: false })
const ids = (items: TranscriptItem[]): string[] => items.map((item) => item.id)

describe('voiceTurnItem', () => {
  it('Given a user and a model turn, Then they become voice-user and voice-agent items with a prefixed id', () => {
    expect(voiceTurnItem(turn('t1', 'user', 5, 'hello'))).toEqual({ kind: 'voice-user', id: 'voice:t1', text: 'hello', at: 5 })
    expect(voiceTurnItem(turn('t2', 'model', 6, 'hi'))).toEqual({ kind: 'voice-agent', id: 'voice:t2', text: 'hi', at: 6 })
  })
})

describe('mergeVoiceTurns', () => {
  it('Given turns before, between and after typed messages, Then they land in time order', () => {
    const items = [user('u1', 100), reply('a1'), user('u2', 300), reply('a2')]
    const merged = mergeVoiceTurns(items, [turn('t3', 'user', 400), turn('t1', 'user', 50), turn('t2', 'model', 200)])
    expect(ids(merged)).toEqual(['voice:t1', 'u1', 'a1', 'voice:t2', 'u2', 'a2', 'voice:t3'])
  })

  it('Given turns that share a time, Then arrival order is kept and an existing item comes first', () => {
    const merged = mergeVoiceTurns([user('u1', 100)], [turn('t1', 'user', 100), turn('t2', 'model', 100)])
    expect(ids(merged)).toEqual(['u1', 'voice:t1', 'voice:t2'])
  })

  it('Given the same turn twice, Then it shows once', () => {
    const merged = mergeVoiceTurns([], [turn('t1', 'user', 1), turn('t1', 'user', 1)])
    expect(ids(merged)).toEqual(['voice:t1'])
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
    expect(merged.filter((item) => !item.kind.startsWith('voice-'))).toEqual(snapshot)
  })

  it('Given no turns, Then the same array comes back', () => {
    const items = [user('u1', 1)]
    expect(mergeVoiceTurns(items, [])).toBe(items)
  })
})
