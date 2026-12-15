import { WorkflowIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { MultiSelectChecklist } from '@/components/MultiSelectChecklist'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { dependencyOptions, isWaiting, waitingChipText, waitingLabel } from './checklist-dependencies'
import type { DrawerTrigger } from './row-drawers'

interface DependsOnProps {
  sessionId: string
  item: ChecklistItem
}

/** The picker, mounted only while it is wanted so a closed row does not follow every other item's change. */
export function DependsOnPicker({ sessionId, item }: DependsOnProps) {
  const items = useChecklistStore((state) => selectSessionChecklist(state, sessionId).checklist?.items)
  const chosen = item.dependsOn ?? []
  const options = dependencyOptions(items ?? [], item.id, CHECKLIST_CAPS.maxDependsOn)
  if (options.length === 0) return <p className="text-xs text-muted-foreground">There are no other items to depend on.</p>
  return (
    <MultiSelectChecklist
      label={`Dependencies of ${item.text}`}
      summary={chosen.length === 0 ? 'None' : chosen.map((id) => `#${id}`).join(', ')}
      options={options.map((option) => ({ value: option.id, label: `#${option.id} ${option.text}`, disabledReason: option.disabledReason ?? undefined }))}
      selected={chosen}
      onChange={(next) => void useChecklistStore.getState().setDependencies(sessionId, item.id, next)}
    />
  )
}

/** What the rail's trigger says: the count (`4 deps`) once the step depends on something, else the plain action. */
export function dependsOnLabel(count: number): string {
  return count === 0 ? 'Depends on' : `${count} ${count === 1 ? 'dep' : 'deps'}`
}

/** The rail's Dependencies trigger: icon-only until the step has dependencies, then `N deps`, or "Waiting on #17 +1" while a dependency is open. Its name starts with the visible text (WCAG 2.5.3) and adds the count, then the full list when the chip abbreviates it; the tooltip says the same. */
export function DependenciesTrigger({ item, trigger }: { item: ChecklistItem; trigger: DrawerTrigger }) {
  const count = item.dependsOn?.length ?? 0
  const name = `${dependsOnLabel(count)} for ${item.text}`
  if (count === 0) {
    return (
      <IconButton id={trigger.id} variant="ghost-muted" size="icon-xs" label={name} aria-expanded={trigger.expanded} aria-controls={trigger.controls} onClick={trigger.onOpen}>
        <WorkflowIcon aria-hidden />
      </IconButton>
    )
  }
  const waitingIds = item.waitingOn ?? []
  const waiting = isWaiting(item)
  const label = waiting ? `${waitingChipText(waitingIds)}. ${name}${waitingIds.length > 1 ? `; ${waitingLabel(waitingIds)}` : ''}` : name
  return (
    <Tooltip>
      {/* The accessible name already says all the tooltip does, so it is not also the description. */}
      <TooltipTrigger asChild aria-describedby={undefined}>
        <Button id={trigger.id} type="button" variant="ghost-muted" size="xs-compact" aria-label={label} aria-expanded={trigger.expanded} aria-controls={trigger.controls} onClick={trigger.onOpen}>
          {waiting ? waitingChipText(waitingIds) : dependsOnLabel(count)}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
