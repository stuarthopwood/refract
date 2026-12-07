// One Settings group per kind (#2049, FR-314): its rows, with the open inline form directly under the row it edits.
import type { MutableRefObject, ReactNode } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { PreinstalledRow } from './PreinstalledRow'
import { rowKey } from './preinstalledRows'
import type { PreinstalledRowItem } from './preinstalledRows'

interface PreinstalledListProps {
  title: string
  description: string
  emptyText: string
  items: PreinstalledRowItem[]
  liveSession: boolean
  /** The row whose inline form is open, if it is in this list. */
  editingKey: string | null
  form: ReactNode
  /** Edit buttons by row key, so the section can return focus to one when its form or dialog closes. */
  editButtons: MutableRefObject<Map<string, HTMLButtonElement>>
  /** Rendered in the group after the rows (the add-a-command control). */
  footer?: ReactNode
  onEdit(item: PreinstalledRowItem): void
  onToggle(item: PreinstalledRowItem): void
  onReset(item: PreinstalledRowItem): void
  onDelete(item: PreinstalledRowItem): void
}

export function PreinstalledList({ title, description, emptyText, items, liveSession, editingKey, form, editButtons, footer, onEdit, onToggle, onReset, onDelete }: PreinstalledListProps) {
  return (
    <SettingsGroup title={title} description={description}>
      {items.length === 0 && (
        <InlineStatus density="compact" className="py-4">
          {emptyText}
        </InlineStatus>
      )}
      {items.map((item) => {
        const key = rowKey(item)
        return (
          <div key={key}>
            <PreinstalledRow
              item={item}
              liveSession={liveSession}
              editRef={(element) => {
                if (element === null) editButtons.current.delete(key)
                else editButtons.current.set(key, element)
              }}
              onEdit={() => onEdit(item)}
              onToggle={() => onToggle(item)}
              onReset={() => onReset(item)}
              onDelete={() => onDelete(item)}
            />
            {editingKey === key && form}
          </div>
        )
      })}
      {footer}
    </SettingsGroup>
  )
}
