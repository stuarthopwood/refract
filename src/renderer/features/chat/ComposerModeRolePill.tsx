// The composer's one Mode · Role · Reasoning pill (#2982): the working-mode radio group, then the Role/model picker, the Reasoning levels, and Approval and Goal / Prewalk where they apply.
import { useEffect, useRef, useState } from 'react'
import { CpuIcon } from 'lucide-react'
import { ModePill, type ModePillCustomSection, type ModePillItem, type ModePillSection } from '@/components/ModePill'
import { formatThinkingLevelLabel, THINKING_LEVEL_LABEL, THINKING_LEVELS } from '@/lib/modelDisplay'
import { friendlyProviderLabel } from '@/lib/providerLabels'
import { notify, useSettingsStore } from '@/state'
import type { ThinkingLevel } from '../../../shared/ipc-model'
import type { WorkingMode } from '../../../shared/workingMode'
import { useApprovalSection } from './ApprovalModePill'
import { useChatAreaAnnouncer } from './chatAreaAnnouncer'
import { composerPillText, composerPillTooltip, LEVEL_ICON, reasoningItemHint, reasoningText, roleText } from './ComposerModeRolePill.model'
import { useGoalPrewalkSection } from './GoalPrewalkMenu'
import { RolePickerBody, useRoleModelSync } from './RolePickerBody'
import { OPEN_ROLE_SWITCHER_EVENT } from './useRoleCycleShortcut'
import { useRoleModelDisplay } from './useRoleModelDisplay'
import { MODE_ITEMS, modeItemsFor, modeTriggerLabel } from './WorkingModeMenu.model'

/** Per-Session pill folding the working mode, role (or pinned model) and Reasoning level into one control; `/role` opens it on the Role row. */
export function ComposerModeRolePill({ sessionId }: { sessionId: string }) {
  useRoleModelSync(sessionId)
  const { session, current, shown, queued, stopped } = useRoleModelDisplay(sessionId)
  const announce = useChatAreaAnnouncer((state) => state.announce)
  const directorStrict = useSettingsStore((state) => state.settings.directorStrict === true)
  const approvalSection = useApprovalSection(sessionId)
  const goalSection = useGoalPrewalkSection(sessionId)
  const [open, setOpen] = useState(false)
  const roleRowRef = useRef<HTMLDivElement>(null)
  const focusRoleOnOpen = useRef(false)

  useEffect(() => {
    function onOpenRoleSwitcher(event: Event) {
      if ((event as CustomEvent<string>).detail !== sessionId) return
      focusRoleOnOpen.current = true
      setOpen(true)
    }
    window.addEventListener(OPEN_ROLE_SWITCHER_EVENT, onOpenRoleSwitcher)
    return () => window.removeEventListener(OPEN_ROLE_SWITCHER_EVENT, onOpenRoleSwitcher)
  }, [sessionId])

  const currentMode = session?.workingMode ?? 'interactive'
  const pendingMode = session?.workingModePending ?? null
  const pendingItem = pendingMode ? MODE_ITEMS.find((item) => item.value === pendingMode) : undefined
  const pendingModeLabel = pendingItem ? `${pendingItem.label} after this turn` : null
  const directorModeLabel = modeTriggerLabel(currentMode, directorStrict)
  const modeLabel = directorModeLabel ?? (MODE_ITEMS.find((item) => item.value === currentMode) ?? MODE_ITEMS[0]!).label

  const nextLevel = session?.pendingSelection?.thinkingLevel ?? null
  const nextLabel = nextLevel ? (THINKING_LEVEL_LABEL[nextLevel] ?? nextLevel) : null
  const level = reasoningText(formatThinkingLevelLabel(session ?? {}), null)
  const nextReasoning = reasoningText(null, nextLabel)

  const text = composerPillText({ modeLabel, role: roleText(shown), reasoning: nextReasoning ?? level })
  const tooltip = composerPillTooltip({
    modeLabel,
    pendingModeLabel,
    role: { shown, current, queued, stopped, currentProvider: session?.lastModel ? friendlyProviderLabel(session.lastModel.provider) : null },
    reasoning: level,
    nextReasoning,
    stopped
  })

  function handleModeSelect(mode: WorkingMode): void {
    if (mode === currentMode && !pendingMode) return
    window.refract.workingMode.set(sessionId, mode).catch((error: unknown) => {
      console.error('working mode change failed', error)
    })
  }

  async function handleReasoningSelect(next: string): Promise<void> {
    const label = THINKING_LEVEL_LABEL[next] ?? next
    const result = await window.refract.model.setThinkingLevel(sessionId, next as ThinkingLevel)
    if (!result.ok) return notify(result.error, sessionId)
    if (result.value.queued) announce(`${label} queued for next turn`)
  }

  const roleSection: ModePillCustomSection = {
    label: 'Role and model',
    entry: { label: 'Choose role or model…', icon: CpuIcon, onSelect: () => roleRowRef.current?.focus() },
    render: () => <RolePickerBody sessionId={sessionId} rowRef={roleRowRef} onDone={() => setOpen(false)} />
  }
  const reasoningItems: ModePillItem<string>[] = THINKING_LEVELS.map((value) => ({
    value,
    label: THINKING_LEVEL_LABEL[value] ?? value,
    hint: reasoningItemHint(value, nextLevel),
    icon: LEVEL_ICON[value]
  }))
  const reasoningSection: ModePillSection = {
    label: 'Reasoning',
    items: reasoningItems,
    value: session?.lastThinkingLevel ?? '',
    onSelect: (next) => void handleReasoningSelect(next)
  }
  const sections = [roleSection, reasoningSection, ...(approvalSection ? [approvalSection] : []), ...(goalSection ? [goalSection] : [])]

  return (
    <ModePill
      scope={sessionId}
      noun="mode, role and reasoning"
      items={modeItemsFor(session)}
      value={currentMode}
      menuLabel="Mode"
      marker
      focusTarget
      queued={queued || nextLevel !== null || pendingMode !== null}
      pinned={shown.pinned}
      triggerLabel={text}
      tooltip={tooltip}
      announcement={pendingModeLabel ?? undefined}
      sections={sections}
      onSelect={handleModeSelect}
      open={open}
      onOpenChange={setOpen}
      onMenuMounted={() => {
        if (!focusRoleOnOpen.current) return
        focusRoleOnOpen.current = false
        roleRowRef.current?.focus()
      }}
      className="max-w-80"
    />
  )
}
