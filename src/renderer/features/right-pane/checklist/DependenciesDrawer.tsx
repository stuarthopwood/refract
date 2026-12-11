import { useState } from 'react'
import { CircleCheckIcon, CircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ChecklistItem } from '../../../../shared/checklist'
import { DependsOnPicker } from './DependsOnDisclosure'

interface DependenciesDrawerProps {
  sessionId: string
  checklistId: string
  item: ChecklistItem
  /** Every item of the checklist, for each dependency's title and state. */
  items: readonly ChecklistItem[]
  onReveal: (itemId: string) => void
}

/** The Dependencies drawer content: each dependency once, with its state in words, as a button that reveals it; Edit opens the picker. */
export function DependenciesDrawer({ sessionId, item, items, onReveal }: DependenciesDrawerProps) {
  const [editing, setEditing] = useState(false)
  const pickerId = `checklist-deps-picker-${item.id}`
  const dependencyIds = [...new Set(item.dependsOn ?? [])]
  return (
    <div data-slot="checklist-dependencies" className="flex flex-col gap-2">
      {dependencyIds.length === 0 ? (
        <p className="text-xs text-muted-foreground">No dependencies yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {dependencyIds.map((id) => {
            const dependency = items.find((entry) => entry.id === id)
            if (!dependency) {
              return (
                <li key={id} className="px-2 py-1 text-xs text-muted-foreground">
                  #{id} (not found)
                </li>
              )
            }
            const done = dependency.status === 'complete'
            return (
              <li key={id}>
                <Button type="button" variant="ghost" size="sm" className="h-auto min-h-6 w-full items-start justify-start whitespace-normal py-1 text-start" onClick={() => onReveal(dependency.id)}>
                  {done ? <CircleCheckIcon aria-hidden /> : <CircleIcon aria-hidden />}
                  <span className="min-w-0 flex-1 break-words">
                    #{dependency.id} {dependency.text}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{done ? 'done' : 'open'}</span>
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`Edit dependencies of ${item.text}`}
          aria-expanded={editing}
          aria-controls={editing ? pickerId : undefined}
          onClick={() => setEditing((current) => !current)}
        >
          Edit
        </Button>
      </div>
      {editing && (
        <div id={pickerId}>
          <DependsOnPicker sessionId={sessionId} item={item} />
        </div>
      )}
    </div>
  )
}
