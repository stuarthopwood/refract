import { useId, useState } from 'react'
import { InlineDisclosure } from '@/components/InlineDisclosure'
import { MultiSelectChecklist } from '@/components/MultiSelectChecklist'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { dependencyOptions } from './checklist-dependencies'

interface DependsOnDisclosureProps {
  sessionId: string
  item: ChecklistItem
}

/** The picker, mounted only while the disclosure is open so a closed row does not follow every other item's change. */
function DependsOnPicker({ sessionId, item }: DependsOnDisclosureProps) {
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

/** "Depends on" for one row: the items this one must wait for, edited by the developer; a refused change shows on the row. */
export function DependsOnDisclosure({ sessionId, item }: DependsOnDisclosureProps) {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const count = item.dependsOn?.length ?? 0
  const label = count === 0 ? 'Depends on' : `Depends on (${count})`
  return (
    <InlineDisclosure open={open} onOpenChange={setOpen} contentId={contentId} label={label} ariaLabel={`${label} for ${item.text}`}>
      {open && <DependsOnPicker sessionId={sessionId} item={item} />}
    </InlineDisclosure>
  )
}
