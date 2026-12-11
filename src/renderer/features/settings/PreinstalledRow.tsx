// One pre-installed or developer-added item (#2049, FR-314): the name and description, then every state as
// text (never colour alone), the path of a developer's file, and the row's buttons. Each button's visible text
// is its action; a hidden suffix names the item, so the accessible name always contains the visible text.
import type { Ref } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { SettingRow } from '@/components/settings/SettingRow'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { itemTitle, rowDomId, rowState } from './preinstalledRows'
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
  const quiet = [state.applyText, state.path].filter((text) => text !== null)
  const hiddenName = ` ${state.spokenName}`
  return (
    <SettingRow
      layout="stacked"
      id={rowDomId(item)}
      label={itemTitle(item)}
      labelAsText
      description={item.description === '' ? undefined : item.description}
      note={
        <>
          <span className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="outline">{state.originText}</Badge>
            {state.editedText !== null && <Badge variant="secondary">{state.editedText}</Badge>}
            {state.enabledText !== null && <span>{state.enabledText}</span>}
          </span>
          {state.clashText !== null && (
            <InlineStatus tone="notice" density="compact" className="px-0 py-0">
              {state.clashText}
            </InlineStatus>
          )}
          {quiet.map((text) => (
            <span key={text} className="text-xs break-all text-muted-foreground">
              {text}
            </span>
          ))}
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <Button ref={editRef} type="button" variant="outline" size="sm" onClick={onEdit}>
          Edit<span className="sr-only">{hiddenName}</span>
        </Button>
        {state.toggleText !== null && (
          <Button type="button" variant="outline" size="sm" onClick={onToggle}>
            {state.toggleText}
            <span className="sr-only">{hiddenName}</span>
          </Button>
        )}
        {state.canReset && (
          <Button type="button" variant="ghost" size="sm" onClick={onReset}>
            Reset to default<span className="sr-only">{hiddenName}</span>
          </Button>
        )}
        {state.canDelete && (
          <Button type="button" variant="ghost-destructive" size="sm" onClick={onDelete}>
            Delete<span className="sr-only">{hiddenName}</span>
          </Button>
        )}
      </div>
    </SettingRow>
  )
}
