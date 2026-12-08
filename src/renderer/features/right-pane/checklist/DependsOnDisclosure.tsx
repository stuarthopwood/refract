import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { MultiSelectChecklist } from '@/components/MultiSelectChecklist'
import { selectSessionChecklist, useChecklistStore } from '@/state/checklist-store'
import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { dependencyOptions } from './checklist-dependencies'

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
  buttonRef: React.RefObject<HTMLButtonElement | null>
  toggle: () => void
  close: () => void
}

/** The open flag, content id and toggle focus target one row shares between its rail button and the picker under the rail. */
export function useDependsOnDisclosure(): DependsOnDisclosureState {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  return { open, contentId, buttonRef, toggle: () => setOpen((current) => !current), close: () => setOpen(false) }
}

/** The rail's "Depends on" toggle: `N deps` while the step has dependencies, so the count and the editor are one control. */
export function DependsOnToggle({ item, disclosure }: { item: ChecklistItem; disclosure: DependsOnDisclosureState }) {
  const label = dependsOnLabel(item.dependsOn?.length ?? 0)
  return (
    <Button
      ref={disclosure.buttonRef}
      type="button"
      variant="ghost"
      size="xs"
      aria-expanded={disclosure.open}
      aria-controls={disclosure.contentId}
      aria-label={`${label} for ${item.text}`}
      onClick={disclosure.toggle}
    >
      {label}
    </Button>
  )
}

/** The picker under the rail; Escape inside it closes it and returns focus to the toggle. */
export function DependsOnPanel({ sessionId, item, disclosure }: DependsOnProps & { disclosure: DependsOnDisclosureState }) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !disclosure.open) return
    event.stopPropagation()
    disclosure.close()
    disclosure.buttonRef.current?.focus()
  }
  return (
    <div id={disclosure.contentId} hidden={!disclosure.open} className="space-y-2" onKeyDown={disclosure.open ? handleKeyDown : undefined}>
      {disclosure.open && <DependsOnPicker sessionId={sessionId} item={item} />}
    </div>
  )
}
