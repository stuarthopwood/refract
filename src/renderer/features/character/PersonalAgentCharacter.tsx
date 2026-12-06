import { XIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { useSplitStore } from '@/state'
import { CharacterCanvas } from './CharacterCanvas'
import { setCharacterHidden, useCharacterHidden } from './characterHidden'
import { useCharacterAvailable } from './useCharacterAvailable'
import { useCharacterState } from './useCharacterState'

/** Class the gutter rule in `character.css` keys on; present only while the corner is mounted. */
export const CHARACTER_CORNER_CLASS = 'character-corner'

/**
 * The Personal Agent's character in the bottom-right of its transcript. It renders nothing for a
 * Project Session, with "Show character" off, once hidden in this pane, or until the manifest validates.
 */
export function PersonalAgentCharacter({ sessionId, paneIndex }: { sessionId: string; paneIndex: number }) {
  const available = useCharacterAvailable(sessionId)
  const hidden = useCharacterHidden(sessionId)
  const paneFocused = useSplitStore((s) => s.paneSessionIds.length < 2 || s.focusedIndex === paneIndex)
  const show = available && !hidden
  const state = useCharacterState(show ? sessionId : null)
  if (!show || !state) return null
  return (
    <div className={`${CHARACTER_CORNER_CLASS} pointer-events-none absolute right-4 bottom-2 z-10`}>
      <CharacterCanvas
        emotion={state.emotion}
        landmarks={state.manifest.landmarks}
        paneFocused={paneFocused}
        hidden={false}
      />
      <IconButton
        label="Hide character"
        size="icon-xs"
        className="pointer-events-auto absolute top-0 right-0"
        onClick={() => setCharacterHidden(sessionId, true)}
      >
        <XIcon aria-hidden="true" />
      </IconButton>
    </div>
  )
}
