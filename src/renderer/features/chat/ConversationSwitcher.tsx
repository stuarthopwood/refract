import { useState } from 'react'
import { PlusIcon } from 'lucide-react'
import { HeaderActionButton } from '@/components/HeaderActionButton'
import { isOpening, useSessionsStore } from '@/state'
import { startNewConversation } from './conversationActions'
import { ConversationsDialog } from './ConversationsDialog'

export function ConversationSwitcher({ sessionId }: { sessionId: string }) {
  const status = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status)
  const opening = useSessionsStore((s) => isOpening(s, sessionId))
  const idle = status === 'idle' || status === 'stopped'
  const canSwitch = idle && !opening
  const [creating, setCreating] = useState(false)
  const [switching, setSwitching] = useState(false)

  async function handleNewConversation() {
    setCreating(true)
    setSwitching(true)
    try {
      await startNewConversation(sessionId)
    } finally {
      setCreating(false)
      setSwitching(false)
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-2">
      <HeaderActionButton
        icon={PlusIcon}
        text="New conversation"
        label="New conversation"
        aria-disabled={!canSwitch || creating || switching}
        className="aria-disabled:opacity-50"
        onClick={() => {
          if (!canSwitch || creating || switching) return
          void handleNewConversation()
        }}
      />
      <ConversationsDialog sessionId={sessionId} idle={idle} canSwitch={canSwitch} switching={switching} onSwitchingChange={setSwitching} />
    </div>
  )
}
