import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import type { CustomVoice } from '../../../shared/gemini-voice'
import { nextFocusAfterRemove, voiceStatusText } from './repliesVoiceOptions'

const LABEL_ID = 'voice-custom-list-label'

interface CustomVoiceListProps {
  voices: CustomVoice[]
  /** Remove is aria-disabled (still focusable) while Spoken replies does not use Gemini. */
  disabled: boolean
  /** The note that explains why Remove is disabled. */
  describedBy: string | undefined
  /** Resolves true once the voice is gone. */
  onRemove(voice: CustomVoice): Promise<boolean>
  /** Where focus goes when the last voice is removed. */
  focusIdField(): void
}

/** The saved custom voices: a name with its Remove button, then the ID and its check status. */
export function CustomVoiceList({ voices, disabled, describedBy, onRemove, focusIdField }: CustomVoiceListProps) {
  const removeButtons = useRef(new Map<string, HTMLButtonElement>())

  const remove = async (voice: CustomVoice): Promise<void> => {
    if (disabled) return
    const next = nextFocusAfterRemove(voices, voice.id)
    if (!(await onRemove(voice))) return
    const target = next === null ? undefined : removeButtons.current.get(next)
    if (target) target.focus()
    else focusIdField()
  }

  return (
    <div className="flex flex-col gap-1 pb-4">
      <h4 id={LABEL_ID} className="text-xs font-medium">
        Custom voices <span className="tabular-nums">({voices.length})</span>
      </h4>
      {voices.length === 0 ? (
        <p className="text-xs text-muted-foreground">No custom voices yet.</p>
      ) : (
        <ul aria-labelledby={LABEL_ID} className="flex flex-col divide-y divide-divider">
          {voices.map((voice) => (
            <li key={voice.id} className="flex flex-col gap-0.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{voice.displayName}</span>
                <Button
                  type="button"
                  variant="text-destructive"
                  size="xs"
                  aria-label={`Remove voice ${voice.displayName}`}
                  aria-disabled={disabled || undefined}
                  aria-describedby={disabled ? describedBy : undefined}
                  ref={(element: HTMLButtonElement | null) => {
                    if (element) removeButtons.current.set(voice.id, element)
                    else removeButtons.current.delete(voice.id)
                  }}
                  onClick={() => void remove(voice)}
                >
                  Remove
                </Button>
              </div>
              <span className="text-xs text-muted-foreground">
                <span className="font-mono [overflow-wrap:anywhere]">{voice.id}</span> · {voiceStatusText(voice.status)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
