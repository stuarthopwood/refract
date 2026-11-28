// The Chat pane toggle: the second fixed rail button, under the Right pane toggle (spec 137 FR-015, FR-033).
import { useEffect, useRef } from 'react'
import { MessageSquareXIcon, MessagesSquareIcon } from 'lucide-react'
import { RailIconButton } from '@/components/RailIconButton'
import { RailToggleTooltip } from './RailToggleTooltip'
import { CHAT_TOGGLE_SHORTCUT } from './rail-toggle-shortcuts'
import { CountBadge } from '@/components/ui/count-badge'
import { useAgentAnnouncementStore } from '@/state/agent-announcement-store'
import { useSessionsStore } from '@/state/sessions-store'
import { useSplitStore } from '@/state/split-store'
import { CHAT_PANEL_DOM_ID } from './chat-panel-id'
import { chatAttentionAnnouncement, chatBadgeCount, chatToggleLabel, chatToggleVerb, needsYouInPanes, type ChatAttention } from './chat-attention'
import { toggleChatPane, useCanToggleChatPane, useChatPaneHidden } from './toggle-chat-pane'

const CHAT_TOGGLE_REASON_ID = 'chat-toggle-disabled-reason'

interface ChatPaneToggleButtonProps extends ChatAttention {
  /** Why the toggle does nothing right now, or null when it works. Shown in the tooltip, so it stays focusable instead of natively disabled. */
  disabledReason: string | null
  onToggle: () => void
}

/** The reason the toggle is inert: no Session to hide or show chat for, or a view with no chat area to collapse. */
export function chatToggleDisabledReason(input: { canToggle: boolean; hasSession: boolean }): string | null {
  if (input.canToggle) return null
  return input.hasSession ? 'Switch to the chat view to hide or show chat' : 'Open a Session to show chat'
}

/** Presentational half, so the markup is testable without stores. The glyph and tooltip name the action a click performs: close glyph and "Hide chat" while showing, chat glyph and "Show chat" while hidden. */
export function ChatPaneToggleButton({ hidden, needsYou, disabledReason, onToggle }: ChatPaneToggleButtonProps) {
  const badge = chatBadgeCount({ hidden, needsYou })
  const Glyph = hidden ? MessagesSquareIcon : MessageSquareXIcon
  const reasonId = CHAT_TOGGLE_REASON_ID
  return (
    <RailIconButton
      label={chatToggleLabel(badge)}
      tooltip={<RailToggleTooltip verb={chatToggleVerb(hidden)} shortcut={CHAT_TOGGLE_SHORTCUT.text} disabledReason={disabledReason} />}
      data-chat-toggle
      // The shared button dims only a native `disabled`; this toggle is aria-disabled so its tooltip stays reachable.
      className="relative aria-disabled:opacity-50"
      aria-expanded={!hidden}
      aria-controls={CHAT_PANEL_DOM_ID}
      aria-keyshortcuts={CHAT_TOGGLE_SHORTCUT.aria}
      aria-disabled={disabledReason === null ? undefined : true}
      // The tooltip is hover/focus-only and not in the accessibility tree, so the reason is also a hidden description.
      aria-describedby={disabledReason === null ? undefined : reasonId}
      onClick={disabledReason === null ? onToggle : undefined}
    >
      <Glyph aria-hidden />
      {badge > 0 && <CountBadge value={badge} tone="accent" />}
      {disabledReason !== null && (
        <span id={reasonId} className="sr-only">
          {disabledReason}
        </span>
      )}
    </RailIconButton>
  )
}

function useAttentionAnnouncement(hidden: boolean, needsYou: number): void {
  const previous = useRef<ChatAttention>({ hidden, needsYou })
  useEffect(() => {
    const current = { hidden, needsYou }
    const message = chatAttentionAnnouncement(previous.current, current)
    previous.current = current
    if (message) useAgentAnnouncementStore.getState().announce(message)
  }, [hidden, needsYou])
}

export function ChatPaneToggle() {
  const hidden = useChatPaneHidden()
  const canToggle = useCanToggleChatPane()
  const paneSessionIds = useSplitStore((s) => s.paneSessionIds)
  const hasSession = paneSessionIds.length > 0
  const needsYou = useSessionsStore((s) => needsYouInPanes(paneSessionIds, s.sessions))
  useAttentionAnnouncement(hidden, needsYou)
  const disabledReason = chatToggleDisabledReason({ canToggle, hasSession })
  return <ChatPaneToggleButton hidden={hidden} needsYou={needsYou} disabledReason={disabledReason} onToggle={() => toggleChatPane()} />
}
