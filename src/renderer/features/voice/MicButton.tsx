import * as React from 'react'
import { MicIcon, SquareIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import type { VoiceRecordingStyle } from '../../../shared/model'

export type MicKeyAction = 'start' | 'stop' | null

/** Space or Enter toggles; a held key, or one with a modifier (the push-to-talk chord has its own handler), does nothing. */
export function micKeyAction(event: Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>, listening: boolean): MicKeyAction {
  if (event.key !== ' ' && event.key !== 'Enter') return null
  if (event.repeat || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return null
  return listening ? 'stop' : 'start'
}

/** Hold style: a real click already ran the pointer path, so only a click with no pointer behind it (`detail` 0: a screen reader or voice-control "press") toggles. Click style toggles on every click. */
export function micClickAction(detail: number, listening: boolean, style: VoiceRecordingStyle): MicKeyAction {
  if (style === 'hold' && detail !== 0) return null
  return listening ? 'stop' : 'start'
}

/** Only Hold to talk records between pointer press and release; in click style both do nothing and the click toggles. */
export function micPointerAction(phase: 'down' | 'up', style: VoiceRecordingStyle): MicKeyAction {
  if (style !== 'hold') return null
  return phase === 'down' ? 'start' : 'stop'
}

interface MicButtonProps {
  /** The push-to-talk chord, shown in the tooltip. */
  chord: string[]
  listening: boolean
  recordingStyle: VoiceRecordingStyle
  onStart: () => void
  onStop: () => void
  /** The pointer was lost before release (touch scroll, window switch): nothing was meant to be sent. */
  onCancel: () => void
}

/** Click style: click to start and again to stop. Hold style: hold the pointer. Either way Space/Enter toggle, and a synthetic press toggles. The name stays "Dictate" and `aria-pressed` carries the state, so a screen reader or voice command never meets a renamed control. */
export function MicButton({ chord, listening, recordingStyle, onStart, onStop, onCancel }: MicButtonProps) {
  // The pointer that started the recording, so a second finger or button cannot end it.
  const holder = React.useRef<number | null>(null)
  const description = recordingStyle === 'hold' ? (listening ? 'Release to stop' : 'Hold to talk') : listening ? 'Click again to stop' : 'Click to start'
  return (
    <IconButton
      label="Dictate"
      description={description}
      size="icon-xs"
      shortcut={chord}
      aria-pressed={listening}
      className="cursor-pointer border-composer-control-border aria-pressed:bg-muted aria-pressed:text-accent-text forced-colors:aria-pressed:border-2 forced-colors:aria-pressed:border-[Highlight]"
      onPointerDown={(event) => {
        if (micPointerAction('down', recordingStyle) !== 'start' || event.button !== 0 || holder.current !== null) return
        holder.current = event.pointerId
        event.currentTarget.setPointerCapture(event.pointerId)
        onStart()
      }}
      onPointerUp={(event) => {
        if (holder.current !== event.pointerId) return
        holder.current = null
        if (micPointerAction('up', recordingStyle) === 'stop') onStop()
      }}
      onPointerCancel={(event) => {
        if (holder.current !== event.pointerId) return
        holder.current = null
        onCancel()
      }}
      onKeyDown={(event) => {
        // Modified Enter yields no toggle, but must still not fire the button's native click.
        if (event.key === 'Enter') event.preventDefault()
        const action = micKeyAction(event.nativeEvent, listening)
        if (!action) return
        event.preventDefault()
        if (action === 'start') onStart()
        else onStop()
      }}
      // The Space keydown already toggled, so its keyup click must not toggle again.
      onKeyUp={(event) => {
        if (event.key === ' ') event.preventDefault()
      }}
      onClick={(event) => {
        const action = micClickAction(event.detail, listening, recordingStyle)
        if (action === 'start') onStart()
        else if (action === 'stop') onStop()
      }}
    >
      {listening ? <SquareIcon /> : <MicIcon />}
    </IconButton>
  )
}
