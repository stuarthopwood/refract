import { BellOffIcon, ListChecksIcon, MessagesSquareIcon, MousePointerClickIcon, NetworkIcon } from 'lucide-react'
import type { ModePillItem } from '@/components/ModePill'
import type { WorkingMode } from '../../../shared/workingMode'

export const MODE_ITEMS: ModePillItem<WorkingMode>[] = [
  { value: 'interactive', label: 'Interactive', hint: 'Normal turns; you answer questions.', icon: MousePointerClickIcon },
  { value: 'plan', label: 'Plan mode', hint: 'Plans first. Restarts the Session to switch.', icon: ListChecksIcon },
  { value: 'grill', label: 'Grill mode', hint: 'Interviews you one question at a time before any code edits.', icon: MessagesSquareIcon },
  { value: 'away', label: 'Away mode', hint: 'Answers questions itself; denies approvals.', icon: BellOffIcon },
  { value: 'director', label: 'Director mode', hint: 'Delegates to Staff; cannot edit files or run commands.', icon: NetworkIcon }
]

/** A Manager cannot enter Director mode (FR-707), so its picker never offers the item. */
export function modeItemsFor(session: { manager?: boolean } | null | undefined): ModePillItem<WorkingMode>[] {
  return session?.manager === true ? MODE_ITEMS.filter((item) => item.value !== 'director') : MODE_ITEMS
}

/**
 * The pill's text. Strict reads as a word beside Director, never colour alone, and is the accessible
 * name too. `undefined` keeps the item's own label for every other mode.
 */
export function modeTriggerLabel(mode: WorkingMode, directorStrict: boolean): string | undefined {
  return mode === 'director' && directorStrict ? 'Director mode · Strict' : undefined
}
