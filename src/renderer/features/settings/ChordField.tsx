// The push-to-talk key field (#2500, FR-009). No chord-capture control existed, so this is a read-only input that
// turns the next chord pressed in it into the setting. A refused chord keeps the old key and says why beside the field.
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { Input } from '@/components/ui/input'
import { getActions } from '@/features/palette/actionRegistry'
import type { PaletteAction } from '@/features/palette/actionRegistry'
import { useSettingsStore } from '@/state'
import { captureChord } from './chordCapture'
import type { ChordKeyEvent } from './chordCapture'

type FieldKeyEvent = ChordKeyEvent & Pick<KeyboardEvent, 'preventDefault' | 'stopPropagation'>

interface ChordFieldDeps {
  actions: readonly PaletteAction[]
  commit(chord: string): Promise<boolean>
  showError(message: string | null): void
}

/** Handles one keydown in the field. A chord the field consumes never reaches the app's own shortcuts. */
export async function handleChordKeyDown(event: FieldKeyEvent, { actions, commit, showError }: ChordFieldDeps): Promise<void> {
  const result = captureChord(event, actions)
  if (result.kind === 'ignore') return
  event.preventDefault()
  event.stopPropagation()
  if (result.kind === 'refused') return showError(result.message)
  const saved = await commit(result.chord)
  showError(saved ? null : 'Could not save the shortcut. Try again.')
}

export function ChordField({ id }: { id: string }) {
  const chord = useSettingsStore((state) => state.settings.voicePushToTalkKey)
  const commit = useSettingsStore((state) => state.setVoicePushToTalkKey)
  const [error, setError] = useState<string | null>(null)
  const errorId = `${id}-error`
  return (
    <div className="flex min-w-0 flex-col items-end gap-1 @max-md:items-start">
      <Input
        id={id}
        readOnly
        spellCheck={false}
        value={chord}
        aria-invalid={error !== null}
        aria-describedby={`${id}-description${error ? ` ${errorId}` : ''}`}
        className="w-56 font-code"
        onKeyDown={(event) => void handleChordKeyDown(event, { actions: getActions(), commit, showError: setError })}
        onBlur={() => setError(null)}
      />
      {error && (
        <InlineStatus tone="error" density="compact" id={errorId} className="p-0">
          {error}
        </InlineStatus>
      )}
    </div>
  )
}
