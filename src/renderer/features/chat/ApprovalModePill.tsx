import { BookmarkCheckIcon, HandIcon, PencilLineIcon, ZapIcon } from 'lucide-react'
import { ModePill, type ModePillItem, type ModePillSection } from '@/components/ModePill'
import { useSessionsStore, useSettingsStore } from '@/state'
import type { ApprovalMode } from '../../../shared/model'
import { approvalChanged, isHandsOnMode } from './composerControls.model'

const MODE_ITEMS: ModePillItem<ApprovalMode>[] = [
  { value: 'ask', label: 'Ask', hint: 'Prompts for file changes and commands.', icon: HandIcon },
  { value: 'ask-and-remember', label: 'Ask and remember', hint: 'Prompts for file reads, changes and commands; remembers the files and folders you approve.', icon: BookmarkCheckIcon },
  { value: 'edit-freely', label: 'Edit freely', hint: 'Prompts for commands only.', icon: PencilLineIcon },
  { value: 'auto', label: 'Auto', hint: 'Never prompts.', icon: ZapIcon }
]

export interface ApprovalControl {
  items: ModePillItem<ApprovalMode>[]
  /** The mode the Session runs in; the app-wide setting while it has no agent. */
  value: ApprovalMode
  /** The queued mode's name, e.g. "Auto after this turn", or null. */
  pendingLabel: string | null
  /** The launched or queued mode is not the default, so the standalone pill shows. */
  changed: boolean
  /** Writes the app-wide setting: it applies to every Session, not only this one. */
  onSelect: (mode: ApprovalMode) => void
}

/** The Approval mode for a Session: one item list and one handler for the standalone pill and the menu section. */
export function useApprovalControl(sessionId: string): ApprovalControl {
  const approvalMode = useSettingsStore((state) => state.settings.approvalMode)
  const setApprovalMode = useSettingsStore((state) => state.setApprovalMode)
  const session = useSessionsStore((state) => state.sessions.find((candidate) => candidate.id === sessionId))
  const isLive = session !== undefined && session.status !== 'stopped'
  const pendingMode = isLive ? session!.pendingMode : null
  const value = isLive ? session!.launchedMode : approvalMode
  const pendingItem = pendingMode ? MODE_ITEMS.find((item) => item.value === pendingMode) : undefined

  return {
    items: MODE_ITEMS,
    value,
    pendingLabel: pendingItem ? `${pendingItem.label} after this turn` : null,
    changed: approvalChanged(value, pendingMode),
    onSelect: (mode) => {
      if (mode === approvalMode) return
      void setApprovalMode(mode)
    }
  }
}

/** The Approval section of the merged mode menu, or null where Approval has no home (Director, Away). */
export function useApprovalSection(sessionId: string): ModePillSection | null {
  const control = useApprovalControl(sessionId)
  const workingMode = useSessionsStore((state) => state.sessions.find((candidate) => candidate.id === sessionId)?.workingMode ?? 'interactive')
  if (!isHandsOnMode(workingMode)) return null
  return { label: 'Approval (all sessions)', items: control.items, value: control.value, onSelect: control.onSelect }
}

/** The standalone Approval pill; the caller decides when it shows. */
export function ApprovalModePill({ sessionId, control }: { sessionId: string; control: ApprovalControl }) {
  return <ModePill scope={sessionId} noun="approval mode" items={control.items} value={control.value} pendingLabel={control.pendingLabel} onSelect={control.onSelect} />
}
