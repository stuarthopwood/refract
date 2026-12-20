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
  /** Reads the selected character's manifest again (the Settings pick changed); the newest request wins. */
  refreshManifest(): void
}

/** Whether a Settings pick differs from the one the manifest was last read for. */
export function shouldRefreshManifest(applied: string | undefined, next: string | undefined): boolean {
  return applied !== next
}

/**
 * The React-free half of `useCharacterState`: one Session's character state from the bridge. It
 * subscribes before reading `getState`, so no event falls between the two, and the one `seq` filter
 * judges both. The manifest is held here, so a swap survives the next state event.
 */
export function createCharacterStateSource(avatar: AvatarApi, sessionId: string, onChange: (state: CharacterState | null) => void): CharacterStateSource {
  let disposed = false
  let manifestRequest = 0
  let manifest: AvatarManifestView | null = null
  let snapshot: Snapshot | null = null
  let lastSeq = 0

  const publish = (): void => {
    if (disposed) return
    if (!manifest) return onChange(null)
    onChange({ manifest, ...(snapshot ?? { emotion: 'idle', restEmotion: 'idle', frameKey: manifest.emotionToFrame.idle }) })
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
  }

  const stopEvents = avatar.onState(apply)

  const refreshManifest = (): void => {
    const request = ++manifestRequest
    void fetchManifest(avatar).then((value) => {
      if (!value || disposed || request !== manifestRequest) return
      manifest = value
      publish()
    })
  }
  refreshManifest()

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
    refreshManifest
  }
}

/**
 * The Personal Agent Session's character state; `null` until the manifest validates, and for no Session.
 * A new `characterId` (the Settings pick) swaps the manifest in place, so the character never unmounts for it.
 */
export function useCharacterState(sessionId: string | null, characterId: string | undefined): CharacterState | null {
  const [state, setState] = useState<CharacterState | null>(null)
  const sourceRef = useRef<{ source: CharacterStateSource; characterId: string | undefined } | null>(null)
  const latestId = useRef(characterId)
  useEffect(() => {
    latestId.current = characterId
  })
  useEffect(() => {
    setState(null)
    if (sessionId === null) return undefined
    const source = createCharacterStateSource(window.refract.avatar, sessionId, setState)
    sourceRef.current = { source, characterId: latestId.current }
    return () => {
      sourceRef.current = null
      source.stop()
    }
  }, [sessionId])
  useEffect(() => {
    const held = sourceRef.current
    if (!held || !shouldRefreshManifest(held.characterId, characterId)) return
    held.characterId = characterId
    held.source.refreshManifest()
  }, [characterId])
  return state
}
