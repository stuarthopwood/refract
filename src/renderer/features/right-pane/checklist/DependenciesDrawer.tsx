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
  const dependencies = (item.dependsOn ?? []).flatMap((id) => items.find((entry) => entry.id === id) ?? [])
  return (
    <div data-slot="checklist-dependencies" className="flex flex-col gap-2">
      {dependencies.length === 0 ? (
        <p className="text-xs text-muted-foreground">This step does not depend on anything.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {dependencies.map((dependency) => {
            const done = dependency.status === 'complete'
            return (
              <li key={dependency.id}>
                <Button type="button" variant="ghost" size="sm" className="h-auto min-h-6 w-full justify-start whitespace-normal py-1 text-start" onClick={() => onReveal(dependency.id)}>
                  {done ? <CircleCheckIcon aria-hidden /> : <CircleIcon aria-hidden />}
                  <span className="min-w-0 flex-1 break-words">
                    #{dependency.id} {dependency.text}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{done ? 'done' : 'not done'}</span>
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <div>
        <Button type="button" size="sm" variant="outline" aria-expanded={editing} onClick={() => setEditing((current) => !current)}>
          Edit
        </Button>
      </div>
      {editing && <DependsOnPicker sessionId={sessionId} item={item} />}
    </div>
  )
}
