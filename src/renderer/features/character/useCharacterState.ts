import { useEffect, useRef, useState } from 'react'
import type { AvatarApi, AvatarEmotion, AvatarFrameKey, AvatarManifestView, AvatarStateEvent, RestEmotion } from '../../../shared/ipc-avatar'
import { isAvatarEmotion, isAvatarFrameKey, isRestEmotion } from './types'
import { manifestProblem } from './validateManifest'

export interface CharacterState {
  emotion: AvatarEmotion
  restEmotion: RestEmotion
  frameKey: AvatarFrameKey
  manifest: AvatarManifestView
}

type Snapshot = Pick<CharacterState, 'emotion' | 'restEmotion' | 'frameKey'>

// Every log line names only why an input was rejected, never the payload (FR-020).
const rejected = (what: string, reason: string): void => console.warn(`[refract] avatar ${what} rejected: ${reason}`)

/** The selected character's validated manifest, or `null` (logged) when it cannot be read or fails validation. */
export async function fetchManifest(avatar: AvatarApi): Promise<AvatarManifestView | null> {
  try {
    const result = await avatar.getManifest()
    const problem = result.ok ? manifestProblem(result.value) : result.error.code
    if (problem !== null || !result.ok) {
      rejected('manifest', problem ?? 'unreadable')
      return null
    }
    return result.value
  } catch {
    rejected('manifest', 'request threw')
    return null
  }
}

export interface CharacterStateSource {
  stop(): void
  /**
   * Reads the manifest for the Settings pick `characterId`, unless it is already shown or loading; the
   * newest request wins. A failed read is retried by the next state event.
   */
  refreshManifest(characterId: string | undefined): void
}

/** No manifest has been read, or requested, yet. */
const UNREAD = Symbol('unread')

/**
 * The React-free half of `useCharacterState`: one Session's character state from the bridge. It
 * subscribes before reading `getState`, so no event falls between the two, and the one `seq` filter
 * judges both. The manifest is held here, so a swap survives the next state event.
 */
export function createCharacterStateSource(
  avatar: AvatarApi,
  sessionId: string,
  characterId: string | undefined,
  onChange: (state: CharacterState | null) => void
): CharacterStateSource {
  let disposed = false
  let manifestRequest = 0
  let manifest: AvatarManifestView | null = null
  let snapshot: Snapshot | null = null
  let lastSeq = 0
  let wanted = characterId
  // The pick the shown manifest was read for, only set once that read has landed.
  let applied: string | undefined | typeof UNREAD = UNREAD
  let loading: string | undefined | typeof UNREAD = UNREAD

  const publish = (): void => {
    if (disposed) return
    if (!manifest) return onChange(null)
    onChange({ manifest, ...(snapshot ?? { emotion: 'idle', restEmotion: 'idle', frameKey: manifest.emotionToFrame.idle }) })
  }

  const syncManifest = (): void => {
    if (applied === wanted || loading === wanted) return
    const request = ++manifestRequest
    const pick = wanted
    loading = pick
    void fetchManifest(avatar).then((value) => {
      if (disposed || request !== manifestRequest) return
      loading = UNREAD
      // The pick moved on (A to B and back to A) while this read ran: drop it and let a fresh sync decide.
      if (pick !== wanted) return syncManifest()
      if (!value) return
      manifest = value
      applied = pick
      publish()
    })
  }

  const apply = (event: AvatarStateEvent): void => {
    if (disposed || event.agentId !== sessionId) return
    if (!Number.isSafeInteger(event.seq) || event.seq <= lastSeq) return
    if (!isAvatarEmotion(event.emotion) || !isRestEmotion(event.restEmotion) || !isAvatarFrameKey(event.frameKey)) {
      rejected('state event', 'emotion or frame key outside the contract')
      return
    }
    lastSeq = event.seq
    snapshot = { emotion: event.emotion, restEmotion: event.restEmotion, frameKey: event.frameKey }
    publish()
    syncManifest()
  }

  const stopEvents = avatar.onState(apply)
  syncManifest()

  void avatar
    .getState(sessionId)
    .then((result) => {
      if (result.ok && result.value) apply(result.value)
    })
    .catch(() => rejected('state snapshot', 'request threw'))

  return {
    stop() {
      disposed = true
      stopEvents()
    },
    refreshManifest(next) {
      wanted = next
      syncManifest()
    }
  }
}

/**
 * The Personal Agent Session's character state; `null` until the manifest validates, and for no Session.
 * A new `characterId` (the Settings pick) swaps the manifest in place, so the character never unmounts for it.
 */
export function useCharacterState(sessionId: string | null, characterId: string | undefined): CharacterState | null {
  const [state, setState] = useState<CharacterState | null>(null)
  const sourceRef = useRef<CharacterStateSource | null>(null)
  const latestId = useRef(characterId)
  useEffect(() => {
    latestId.current = characterId
  })
  useEffect(() => {
    setState(null)
    if (sessionId === null) return undefined
    const source = createCharacterStateSource(window.refract.avatar, sessionId, latestId.current, setState)
    sourceRef.current = source
    return () => {
      sourceRef.current = null
      source.stop()
    }
  }, [sessionId])
  useEffect(() => {
    sourceRef.current?.refreshManifest(characterId)
  }, [characterId])
  return state
}
