import { BotIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { EMPTY_READOUT_ENTRY, useReadoutStore } from '@/state'
import type { SubagentItem } from './subagentChainStatus'
import { openSubagentInPanel } from './SubagentRow'

/** An icon button opening one agent in the Subagents panel. Before the agent's live registry entry exists it selects it by key and the panel picks it up on arrival. */
export function AgentShowButton({ item, name, sessionId }: { item: SubagentItem; name: string; sessionId: string | null }) {
  const subagents = useReadoutStore((s) => (sessionId ? (s.bySession[sessionId] ?? EMPTY_READOUT_ENTRY).subagents : EMPTY_READOUT_ENTRY.subagents))
  if (!sessionId) return null
  const match = subagents.find((s) => s.toolCallId === item.toolCallId && s.specIndex === item.specIndex)
  return (
    <IconButton
      variant="ghost"
      size="icon-xs"
      label={`Show ${name} in Subagents panel`}
      onClick={(event) => openSubagentInPanel(sessionId, { id: match?.id, toolCallId: item.toolCallId, specIndex: item.specIndex }, event.currentTarget)}
    >
      <BotIcon aria-hidden className="size-4" />
    </IconButton>
  )
}
