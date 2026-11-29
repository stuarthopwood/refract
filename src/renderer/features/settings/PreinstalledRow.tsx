// One pre-installed or developer-added item (#2049, FR-314): the name and description, then every state as
// text (never colour alone), the path of a developer's file, and the row's buttons, each named for the item.
import type { Ref } from 'react'
import { SettingRow } from '@/components/settings/SettingRow'
import { Button } from '@/components/ui/button'
import { rowKey, rowState } from './preinstalledRows'
import type { PreinstalledRowItem } from './preinstalledRows'

interface PreinstalledRowProps {
  item: PreinstalledRowItem
  liveSession: boolean
  editRef: Ref<HTMLButtonElement>
  onEdit(): void
  onToggle(): void
  onReset(): void
  onDelete(): void
}

export function PreinstalledRow({ item, liveSession, editRef, onEdit, onToggle, onReset, onDelete }: PreinstalledRowProps) {
  const state = rowState(item, liveSession)
  const id = `preinstalled-${rowKey(item).replace(/[^a-z0-9-]/gi, '-')}`
  const stateText = [state.originText, state.enabledText, state.editedText].filter((text) => text !== null).join(' · ')
  const notes = [state.clashText, state.applyText, state.path].filter((text) => text !== null)
  return (
    <SettingRow
      id={id}
      label={item.kind === 'command' ? `/${item.name}` : item.name}
      labelAsText
      layout="stacked"
      description={item.description === '' ? undefined : item.description}
      note={
        <>
          <span className="text-xs">{stateText}</span>
          {notes.map((text) => (
            <span key={text} className="text-xs break-all text-muted-foreground">
              {text}
            </span>
          ))}
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <Button ref={editRef} type="button" variant="outline" size="sm" aria-label={state.editLabel} onClick={onEdit}>
          Edit
        </Button>
        {state.toggleText !== null && state.toggleLabel !== null && (
          <Button type="button" variant="outline" size="sm" aria-label={state.toggleLabel} onClick={onToggle}>
            {state.toggleText}
          </Button>
        )}
        {state.resetLabel !== null && (
          <Button type="button" variant="ghost" size="sm" aria-label={state.resetLabel} onClick={onReset}>
            Reset to default
          </Button>
        )}
        {state.deleteLabel !== null && (
          <Button type="button" variant="ghost" size="sm" aria-label={state.deleteLabel} onClick={onDelete}>
            Delete
          </Button>
        )}
      </div>
    </SettingRow>
  )
}
