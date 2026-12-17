import { useEffect } from 'react'
import { useSessionsStore } from '@/state/sessions-store'
import { useSettingsStore } from '@/state/settings-store'
import { EMPTY_TRANSCRIPT, useTranscriptStore } from '@/state/transcript-store'
import { useVoiceStore } from '@/state/voice-store'
import type { SessionStatus, TranscriptItem } from '../../../shared/model'
import { SPEECH_IDLE, speechReduce, type SpeechEvent, type SpeechState } from './replySpeech'

/** What was seen of one transcript item: text only matters for replies, which are spoken as they grow. */
interface ItemMemo {
  text: string
  finished: boolean
}

interface Tracked {
  sessionId: string
  generation: number
  status: SessionStatus
  items: readonly TranscriptItem[]
  seen: Map<string, ItemMemo | null>
}

const replyIdOf = (generation: number, itemId: string): string => `${generation}:${itemId}`
/** The most synthesis requests the host may have outstanding for a reply. */
const MAX_SPEAKS_IN_FLIGHT = 2

/** Speaks the Personal Agent's replies as they stream; returns the disposer. Project Sessions are never followed. */
export function startSpokenReplies(): () => void {
  let speech: SpeechState = SPEECH_IDLE
  let tracked: Tracked | null = null
  // Only the developer's stops (button, palette, push-to-talk) bump `stopRequests`; this hook's own stops go through `stopOwnSpeech`, which does not.
  let lastStopRequests = useVoiceStore.getState().stopRequests
  let lastSpeakError = useVoiceStore.getState().speakError
  let running = false
  let again = false
  // Bridge calls start in order. Up to two `speak` calls overlap, so the host can synthesise the next sentence while the previous one is handed to the player; the host orders the playback. A stop runs alone: after every earlier send, and before any later one.
  // An idle queue runs the call at once, so the first sentence is not delayed by a tick; a synchronous throw still becomes a rejection the queue absorbs.
  const queue: { exclusive: boolean; call: () => Promise<unknown> }[] = []
  let active = 0
  let exclusiveActive = false
  function pump(): void {
    for (let next = queue[0]; next && !exclusiveActive; next = queue[0]) {
      if (next.exclusive ? active > 0 : active >= MAX_SPEAKS_IN_FLIGHT) return
      queue.shift()
      active += 1
      exclusiveActive = next.exclusive
      new Promise<unknown>((resolve) => resolve(next.call()))
        .catch(() => undefined)
        .finally(() => {
          active -= 1
          exclusiveActive = false
          pump()
        })
    }
  }
  function enqueue(call: () => Promise<unknown>, exclusive = false): void {
    queue.push({ exclusive, call })
    pump()
  }

  function dispatch(event: SpeechEvent, sessionId: string | null): void {
    const step = speechReduce(speech, event)
    // Stored before the effects run: an effect can write a store that re-enters `sync`.
    speech = step.state
    const voice = useVoiceStore.getState()
    for (const effect of step.effects) {
      if (effect.type === 'stopSpeaking') {
        enqueue(() => voice.stopOwnSpeech(), true)
      } else if (sessionId === null) continue
      else if (effect.type === 'speak') enqueue(() => voice.speak(sessionId, effect.replyId, effect.index, effect.text))
      else voice.markReplyCapped(sessionId, effect.replyId)
    }
  }

  // A history load, a reload or the toggle turning on: what is already there is skipped, a reply still streaming is watermarked.
  function baseline(sessionId: string, generation: number, status: SessionStatus, items: readonly TranscriptItem[]): void {
    const seen = new Map<string, ItemMemo | null>()
    tracked = { sessionId, generation, status, items, seen }
    for (const item of items) {
      if (item.kind !== 'assistant-text') {
        seen.set(item.id, null)
        continue
      }
      seen.set(item.id, { text: item.text, finished: !item.streaming })
      if (item.streaming) dispatch({ type: 'watermark', replyId: replyIdOf(generation, item.id), text: item.text }, sessionId)
    }
  }

  function follow(current: Tracked, items: readonly TranscriptItem[]): void {
    current.items = items
    for (const item of items) {
      const prior = current.seen.get(item.id)
      if (prior === undefined && (item.kind === 'user' || item.kind === 'turn-error')) dispatch({ type: 'stop', external: false }, current.sessionId)
      if (item.kind !== 'assistant-text') {
        if (prior === undefined) current.seen.set(item.id, null)
        continue
      }
      if (prior?.finished) continue
      const replyId = replyIdOf(current.generation, item.id)
      current.seen.set(item.id, { text: item.text, finished: !item.streaming })
      if (!item.streaming) dispatch({ type: 'finished', replyId, text: item.text }, current.sessionId)
      else if (prior?.text !== item.text) dispatch({ type: 'textGrew', replyId, text: item.text }, current.sessionId)
    }
  }

  function step(): void {
    const voice = useVoiceStore.getState()
    if (voice.stopRequests !== lastStopRequests) {
      lastStopRequests = voice.stopRequests
      dispatch({ type: 'stop', external: true }, tracked?.sessionId ?? null)
    }
    if (voice.speakError !== lastSpeakError) {
      lastSpeakError = voice.speakError
      if (voice.speakError) dispatch({ type: 'error', replyId: voice.speakError.replyId }, tracked?.sessionId ?? null)
    }

    const session = useSessionsStore.getState().sessions.find((candidate) => candidate.kind === 'personal' && !candidate.archivedAt)
    const active = voice.available && useSettingsStore.getState().settings.voiceRepliesEnabled === true && session !== undefined
    if (!active) {
      if (tracked) dispatch({ type: 'stop', external: false }, tracked.sessionId)
      tracked = null
      return
    }
    if (tracked && tracked.sessionId !== session.id) {
      dispatch({ type: 'stop', external: false }, tracked.sessionId)
      tracked = null
    }
    const transcript = useTranscriptStore.getState().bySession[session.id] ?? EMPTY_TRANSCRIPT
    if (!tracked || tracked.generation !== transcript.generation) {
      baseline(session.id, transcript.generation, session.status, transcript.items)
      return
    }
    if (session.status === 'stopped' && tracked.status !== 'stopped') dispatch({ type: 'stop', external: false }, tracked.sessionId)
    tracked.status = session.status
    if (tracked.items !== transcript.items) follow(tracked, transcript.items)
  }

  // A write made by an effect lands here again mid-pass; it is folded into one more pass instead of nesting.
  function sync(): void {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        step()
      } while (again)
    } finally {
      running = false
    }
  }

  sync()
  const stops = [
    useTranscriptStore.subscribe(sync),
    useSessionsStore.subscribe(sync),
    useSettingsStore.subscribe(sync),
    useVoiceStore.subscribe(sync)
  ]
  return () => stops.forEach((stop) => stop())
}

/** Mounted once in the app shell. */
export function useSpokenReplies(): void {
  useEffect(() => startSpokenReplies(), [])
}
