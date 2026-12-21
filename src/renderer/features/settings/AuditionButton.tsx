import { useEffect, useReducer } from 'react'
import { Volume2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useVoiceGeminiStore } from '@/state/voice-gemini-store'
import { useVoiceStore } from '@/state/voice-store'
import { auditionReducer, IDLE_AUDITION } from './auditionState'

interface AuditionButtonProps {
  /** The voice to play; null is the default voice. */
  voiceId: string | null
  /** How the voice is spoken of in the announcement. */
  voiceName: string
  /** The id of the note that says why a sample cannot play; its presence makes the button aria-disabled. */
  unavailableReasonId: string | undefined
  /** The id of the failure line shown for the last sample; the button points at it so a screen reader hears why nothing played. */
  errorId?: string | undefined
}

/** Plays one fixed sample sentence; the text swap and the live region carry the state, never colour or sound alone. */
export function AuditionButton({ voiceId, voiceName, unavailableReasonId, errorId }: AuditionButtonProps) {
  const [state, dispatch] = useReducer(auditionReducer, IDLE_AUDITION)
  const auditionVoice = useVoiceGeminiStore((store) => store.auditionVoice)
  const auditionError = useVoiceGeminiStore((store) => store.auditionError)
  const speaking = useVoiceStore((store) => store.speaking !== null)
  const cancelAudition = useVoiceGeminiStore((store) => store.cancelAudition)
  const blocked = unavailableReasonId !== undefined && !state.playing
  const describedBy = [blocked ? unavailableReasonId : undefined, errorId].filter(Boolean).join(' ') || undefined

  // The sample plays through the reply path, so the end of reply speech is the end of the sample.
  useEffect(() => {
    dispatch({ type: 'speaking', speaking })
  }, [speaking])

  // A synthesis failure can arrive after the press succeeded, when no speech will ever start to end the sample.
  useEffect(() => {
    if (auditionError !== null) dispatch({ type: 'stopped' })
  }, [auditionError])

  const press = async (): Promise<void> => {
    if (state.playing) {
      cancelAudition()
      dispatch({ type: 'stopped' })
      return
    }
    if (blocked) return
    if (!(await auditionVoice(voiceId))) return
    dispatch({ type: 'started', voiceName })
    if (useVoiceStore.getState().speaking !== null) dispatch({ type: 'speaking', speaking: true })
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-disabled={blocked || undefined}
        aria-describedby={describedBy}
        onClick={() => void press()}
      >
        <Volume2Icon aria-hidden />
        {state.playing ? 'Stop' : 'Play sample'}
      </Button>
      <span className="sr-only" role="status">
        {state.announcement}
      </span>
    </>
  )
}
