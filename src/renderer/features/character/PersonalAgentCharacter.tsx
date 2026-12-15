import { XIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { FLOATING_ICON_BUTTON_CLASS } from '@/components/ui/message-scroller'
import { cn } from '@/lib/utils'
import { useSettingsStore, useSplitStore } from '@/state'
import { focusComposer } from '@/features/chat/useConversationActions'
import { CharacterCanvas } from './CharacterCanvas'
import { useCharacterAvailable } from './useCharacterAvailable'
import { useCharacterState } from './useCharacterState'
import { useComposerActivity } from './useComposerActivity'

/** Class the gutter rule in `character.css` keys on; present only while the corner is mounted. */
export const CHARACTER_CORNER_CLASS = 'character-corner'

/**
 * The Personal Agent's character in the bottom-right of its transcript. It renders nothing for a
 * Project Session, with "Show character" off, or until the manifest validates. Hide turns that same
 * setting off. It also reports composer activity to Rust, for the Personal Agent Session only.
 */
export function PersonalAgentCharacter({ sessionId, paneIndex }: { sessionId: string; paneIndex: number }) {
  const show = useCharacterAvailable(sessionId)
  const paneFocused = useSplitStore((s) => s.paneSessionIds.length < 2 || s.focusedIndex === paneIndex)
  const characterId = useSettingsStore((s) => s.settings.personalAgentCharacterId)
  const setCharacterOn = useSettingsStore((s) => s.setPersonalAgentCharacter)
  const state = useCharacterState(show ? sessionId : null, characterId)
  useComposerActivity(show ? sessionId : null)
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
        label="Hide character"
        size="icon-xs"
        className={cn(FLOATING_ICON_BUTTON_CLASS, 'pointer-events-auto absolute top-0 right-0 size-9')}
        onClick={() => {
          void setCharacterOn(false)
          // Hide unmounts the focused button, which would drop focus to the page.
          focusComposer(sessionId)
        }}
      >
        <XIcon aria-hidden="true" />
      </IconButton>
    </div>
  )
}
