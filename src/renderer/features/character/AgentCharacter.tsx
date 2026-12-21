import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useSettingsStore } from '@/state'
import type { CharacterSizePlacement } from '../../../shared/ipc-avatar'
import { characterSizeIn } from '../../../shared/characterPlacements'
import { CharacterCanvas } from './CharacterCanvas'
import { sizeToPx } from './characterSize'
import { useCharacterAvailable } from './useCharacterAvailable'
import { useCharacterState } from './useCharacterState'

export interface AgentCharacterProps {
  sessionId: string
  /** Which switch and size setting this instance follows. */
  placement: CharacterSizePlacement
  /** A smaller CSS size for a slot narrower than the chosen one (`fitSize`); defaults to the placement's chosen size. */
  sizePx?: number
  /** False while another pane has focus, which stops this instance's loop; defaults to true. */
  paneFocused?: boolean
  className?: string
  /** Overlay controls, laid over the character inside its hover group (`group/character`). */
  children?: ReactNode
}

/**
 * The one character component every placement uses. It renders nothing unless the placement's switch
 * is on, the Session is the Personal Agent's and the manifest validated; each instance runs its own loop gate.
 */
export function AgentCharacter({ sessionId, placement, sizePx, paneFocused = true, className, children }: AgentCharacterProps) {
  const show = useCharacterAvailable(sessionId, placement)
  const characterId = useSettingsStore((s) => s.settings.personalAgentCharacterId)
  const size = useSettingsStore((s) => characterSizeIn(s.settings, placement))
  const state = useCharacterState(show ? sessionId : null, characterId)
  if (!show || !state) return null
  const { manifest } = state
  return (
    <div data-character-placement={placement} data-character-size={size} className={cn('group/character relative', className)}>
      <CharacterCanvas
        characterId={manifest.id}
        emotion={state.emotion}
        frameKey={state.frameKey}
        idleFrameKey={manifest.emotionToFrame.idle}
        landmarks={manifest.landmarks}
        accentHex={manifest.accentHex}
        motion={manifest.motion}
        paneFocused={paneFocused}
        sizePx={sizePx ?? sizeToPx(size)}
      />
      {children}
    </div>
  )
}
