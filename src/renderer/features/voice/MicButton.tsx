import * as React from 'react'
import { MicIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'

export type MicKeyAction = 'start' | 'stop' | null

/** Space or Enter toggles; a held key, or one with a modifier (the push-to-talk chord has its own handler), does nothing. */
export function micKeyAction(event: Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>, listening: boolean): MicKeyAction {
  if (event.key !== ' ' && event.key !== 'Enter') return null
  if (event.repeat || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return null
  return listening ? 'stop' : 'start'
}

interface MicButtonProps {
  /** The push-to-talk chord, shown in the tooltip. */
  chord: string[]
  listening: boolean
  onStart: () => void
  onStop: () => void
  /** The pointer was lost before release (touch scroll, window switch): nothing was meant to be sent. */
  onCancel: () => void
}

/** Hold to dictate with a pointer, or press Space/Enter to start and again to stop. It has no click handler: a click would double the pointer path. */
export function MicButton({ chord, listening, onStart, onStop, onCancel }: MicButtonProps) {
  // The pointer that started the recording, so a second finger or button cannot end it.
  const holder = React.useRef<number | null>(null)
  return (
    <IconButton
      label="Dictate"
      shortcut={chord}
      aria-pressed={listening}
      className="cursor-pointer border-composer-control-border"
      onPointerDown={(event) => {
        if (event.button !== 0 || holder.current !== null) return
        holder.current = event.pointerId
        event.currentTarget.setPointerCapture(event.pointerId)
        onStart()
      }}
      onPointerUp={(event) => {
        if (holder.current !== event.pointerId) return
        holder.current = null
        onStop()
      }}
      onPointerCancel={(event) => {
        if (holder.current !== event.pointerId) return
        holder.current = null
        onCancel()
      }}
      onKeyDown={(event) => {
        const action = micKeyAction(event.nativeEvent, listening)
        if (!action) return
        event.preventDefault()
        if (action === 'start') onStart()
        else onStop()
      }}
    >
      <MicIcon />
    </IconButton>
  )
}
