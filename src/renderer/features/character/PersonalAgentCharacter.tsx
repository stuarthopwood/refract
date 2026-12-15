import { XIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { FLOATING_ICON_BUTTON_CLASS } from '@/components/ui/message-scroller'
import { cn } from '@/lib/utils'
import { useSettingsStore, useSplitStore } from '@/state'
import { focusComposer } from '@/features/chat/useConversationActions'
import { AgentCharacter } from './AgentCharacter'
import { useAnyCharacterPlacementOn } from './useCharacterAvailable'
import { useComposerActivity } from './useComposerActivity'

/** Class the gutter rules in `character.css` key on; present only while the corner is mounted. */
export const CHARACTER_CORNER_CLASS = 'character-corner'

// Opacity only, so the button stays in the tab order; it takes pointer events only while visible, and is always
// visible where there is no hover and in forced colours.
const HIDE_REVEAL_CLASS = [
  'pointer-events-none opacity-0 transition-opacity motion-reduce:transition-none',
  'group-focus-within/character:pointer-events-auto group-focus-within/character:opacity-100',
  'group-hover/character:pointer-events-auto group-hover/character:opacity-100',
  '[@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100',
  'forced-colors:pointer-events-auto forced-colors:opacity-100'
].join(' ')

/**
 * The Personal Agent's character in the bottom-right of its transcript. It renders nothing for a
 * Project Session, with "Show character" off, or until the manifest validates. Hide turns that same
 * setting off. It also reports composer activity to Rust, for the Personal Agent Session only.
 */
export function PersonalAgentCharacter({ sessionId, paneIndex }: { sessionId: string; paneIndex: number }) {
  const paneFocused = useSplitStore((s) => s.paneSessionIds.length < 2 || s.focusedIndex === paneIndex)
  const setCharacterOn = useSettingsStore((s) => s.setPersonalAgentCharacter)
  useComposerActivity(useAnyCharacterPlacementOn(sessionId) ? sessionId : null)
  return (
    <AgentCharacter
      sessionId={sessionId}
      placement="corner"
      paneFocused={paneFocused}
      className={cn(CHARACTER_CORNER_CLASS, 'pointer-events-none absolute right-4 bottom-2 z-10')}
    >
      <IconButton
        label="Hide character"
        size="icon-xs"
        aria-describedby={undefined}
        className={cn(FLOATING_ICON_BUTTON_CLASS, HIDE_REVEAL_CLASS, 'absolute -top-2 -right-2')}
        onClick={() => {
          void setCharacterOn(false)
          // Hide unmounts the focused button, which would drop focus to the page.
          focusComposer(sessionId)
        }}
      >
        <XIcon aria-hidden="true" />
      </IconButton>
    </AgentCharacter>
  )
}
