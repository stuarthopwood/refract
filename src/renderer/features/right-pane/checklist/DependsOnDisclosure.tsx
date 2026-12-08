import { useId, useState, type KeyboardEvent } from 'react'
import { WorkflowIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { DependencyLinks } from '@/components/DependencyLinks'
import { MultiSelectChecklist } from '@/components/MultiSelectChecklist'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { dependencyOptions, isWaiting, waitingLabel } from './checklist-dependencies'

interface DependsOnProps {
  sessionId: string
  item: ChecklistItem
}

/** The picker, mounted only while the disclosure is open so a closed row does not follow every other item's change. */
function DependsOnPicker({ sessionId, item }: DependsOnProps) {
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

/** What the rail's toggle says: the count (`4 deps`) once the step depends on something, else the plain action. */
export function dependsOnLabel(count: number): string {
  return count === 0 ? 'Depends on' : `${count} ${count === 1 ? 'dep' : 'deps'}`
}

export interface DependsOnDisclosureState {
  open: boolean
  contentId: string
  /** The toggle's DOM id: it moves between the actions and the metadata when the count passes 0, so focus is returned by id, never by a ref to one mount. */
  toggleId: string
  toggle: () => void
  close: () => void
}

/** The open flag, ids and toggle one row shares between its rail button and the picker under the rail. */
export function useDependsOnDisclosure(): DependsOnDisclosureState {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  return { open, contentId, toggleId: `${contentId}-toggle`, toggle: () => setOpen((current) => !current), close: () => setOpen(false) }
}

/** The rail's "Depends on" toggle: icon-only until the step has dependencies, then `N deps`; its name and tooltip also say who the step is waiting on, so the count, the editor and the wait are one control. */
export function DependsOnToggle({ item, disclosure }: { item: ChecklistItem; disclosure: DependsOnDisclosureState }) {
  const count = item.dependsOn?.length ?? 0
  const name = `${dependsOnLabel(count)} for ${item.text}`
  if (count === 0) {
    return (
      <IconButton id={disclosure.toggleId} size="icon-xs" label={name} aria-expanded={disclosure.open} aria-controls={disclosure.contentId} onClick={disclosure.toggle}>
        <WorkflowIcon aria-hidden />
      </IconButton>
    )
  }
  const label = isWaiting(item) ? `${name}. ${waitingLabel(item.waitingOn ?? [])}` : name
  return (
    <Tooltip>
      {/* The accessible name already says all the tooltip does, so it is not also the description. */}
      <TooltipTrigger asChild aria-describedby={undefined}>
        <Button
          id={disclosure.toggleId}
          type="button"
          variant="ghost"
          size="xs-compact"
          aria-label={label}
          aria-expanded={disclosure.open}
          aria-controls={disclosure.contentId}
          onClick={disclosure.toggle}
        >
          {dependsOnLabel(count)}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The picker under the rail; Escape inside it closes it and returns focus to the toggle. */
export function DependsOnPanel({ sessionId, checklistId, item, disclosure }: DependsOnProps & { checklistId: string; disclosure: DependsOnDisclosureState }) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !disclosure.open) return
    event.stopPropagation()
    disclosure.close()
    event.currentTarget.ownerDocument.getElementById(disclosure.toggleId)?.focus()
  }
  return (
    <div id={disclosure.contentId} hidden={!disclosure.open} className="space-y-2" onKeyDown={disclosure.open ? handleKeyDown : undefined}>
      {disclosure.open && isWaiting(item) && (
        <DependencyLinks
          lead="Waiting on"
          ids={item.waitingOn ?? []}
          onOpen={(itemId) => useChecklistStore.getState().requestReveal({ sessionId, checklistId, itemId })}
        />
      )}
      {disclosure.open && <DependsOnPicker sessionId={sessionId} item={item} />}
    </div>
  )
}
