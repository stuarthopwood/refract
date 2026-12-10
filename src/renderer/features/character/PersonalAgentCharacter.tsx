import { XIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { IconButton } from '@/components/IconButton'
import { FLOATING_ICON_BUTTON_CLASS } from '@/components/ui/message-scroller'
import { cn } from '@/lib/utils'
import { useSettingsStore, useSplitStore } from '@/state'
import { CharacterCanvas } from './CharacterCanvas'
import { claimControlFocus, focusComposer, requestControlFocus } from './characterFocus'
import { setCharacterHidden, useCharacterHidden } from './characterHidden'
import { useCharacterAvailable } from './useCharacterAvailable'
import { useCharacterState } from './useCharacterState'
import { useComposerActivity } from './useComposerActivity'

/** Class the gutter rule in `character.css` keys on; present only while the corner is mounted. */
export const CHARACTER_CORNER_CLASS = 'character-corner'

/** How long Hide waits for the Show button to mount before focus falls back to the composer. */
const SHOW_BUTTON_WAIT_MS = 300

/**
 * The Personal Agent's character in the bottom-right of its transcript. It renders nothing for a
 * Project Session, with "Show character" off, once hidden in this pane, or until the manifest validates.
 * It also reports composer activity to Rust, for the Personal Agent Session only.
 */
export function PersonalAgentCharacter({ sessionId, paneIndex }: { sessionId: string; paneIndex: number }) {
  const available = useCharacterAvailable(sessionId)
  const hidden = useCharacterHidden(sessionId)
  const paneFocused = useSplitStore((s) => s.paneSessionIds.length < 2 || s.focusedIndex === paneIndex)
  const show = available && !hidden
  const characterId = useSettingsStore((s) => s.settings.personalAgentCharacterId)
  const state = useCharacterState(show ? sessionId : null, characterId)
  useComposerActivity(available ? sessionId : null)
  const hideRef = useRef<HTMLButtonElement>(null)
  const mounted = show && state !== null
  // Show just unmounted the button that had focus; this one takes it.
  useEffect(() => {
    if (mounted && claimControlFocus(sessionId, 'hide')) hideRef.current?.focus()
  }, [mounted, sessionId])
  if (!show || !state) return null
  const { manifest } = state
  return (
    <div className={`${CHARACTER_CORNER_CLASS} pointer-events-none absolute right-4 bottom-2 z-10`}>
      <CharacterCanvas
        characterId={manifest.id}
        emotion={state.emotion}
        frameKey={state.frameKey}
        idleFrameKey={manifest.emotionToFrame.idle}
        landmarks={manifest.landmarks}
        accentHex={manifest.accentHex}
        paneFocused={paneFocused}
      />
      <IconButton
        ref={hideRef}
        label="Hide character"
        size="icon-xs"
        className={cn(FLOATING_ICON_BUTTON_CLASS, 'pointer-events-auto absolute top-0 right-0 size-9')}
        onClick={() => {
          setCharacterHidden(sessionId, true)
          requestControlFocus(sessionId, 'show', SHOW_BUTTON_WAIT_MS, () => focusComposer(sessionId))
        }}
      >
        <XIcon aria-hidden="true" />
      </IconButton>
    </div>
  )
}
